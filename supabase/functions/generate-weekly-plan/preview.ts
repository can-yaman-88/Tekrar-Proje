// A week planned and recorded as a preview — the part of the weekly plan the
// study assistant asks for too ("bu haftayı planla", "eksik konular için
// telafi planı"), so a plan shown in the chat is exactly the plan this screen
// would have shown, and is applied and undone the same way.
//
// 1. Read what the student asked of the week — this week's words, and what
//    they asked of every week — into planner settings. The model maps words
//    to settings; it never touches the schedule.
// 2. Score every topic and lay the chosen work out across the week within a
//    daily time budget — deterministic code, steered by those settings.
// 3. Ask the model only to phrase each slot; fall back to templates if it fails.
// 4. Record the plan as a run: a preview until applied.
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import {
  DirectiveParseSchema,
  type PlanCourseMinutes,
  type PlanDirectives,
  PlanPhrasingSchema,
  type WeeklyPlanMode,
  type WeeklyPlanResponse,
} from '../_shared/contracts/weekly-plan.contract.ts';
import { addDays, isoWeekday } from '../_shared/domain/dates.ts';
import type { StudyStyle } from '../_shared/domain/study-style.ts';
import type { Env } from '../_shared/env.ts';
import { errorMessage, HttpError } from '../_shared/errors.ts';
import { assertPromptSize, sanitiseForPrompt } from '../_shared/llm/guards.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import type { UserLlmSettings } from '../_shared/user-model.ts';
import {
  buildDirectivesPrompt,
  describeDirectives,
  DIRECTIVES_SYSTEM_PROMPT,
  type DirectiveRefs,
  EMPTY_DIRECTIVES,
  isEmptyDirectives,
  mergeDirectives,
  nameRefs,
  resolveDirectives,
} from './directives.ts';
import { fallbackCopy, planWeek, type PlanSlot } from './planner.ts';
import { buildUserPrompt, systemPrompt } from './prompt.ts';
import { buildPlanRows, type PlanTaskRow, WeeklyPlanRepository } from './repository.ts';

/** Less than this left, and phrasing is skipped: the templates are a fine plan. */
const MIN_PHRASING_MS = 15_000;
/** weekly_plan_runs.request_text holds at most this many characters. */
const MAX_STORED_REQUEST = 1000;

/**
 * The request as a run keeps it. The plan screen stops at 1000 characters, but
 * the study assistant writes the request itself and can say more; the column
 * refused that, and the whole preview failed with it.
 */
export function storedRequest(text: string | null): string | null {
  if (text === null) return null;
  // Counted by code point, as Postgres counts char_length.
  const chars = Array.from(text);
  return chars.length <= MAX_STORED_REQUEST ? text : `${chars.slice(0, MAX_STORED_REQUEST - 1).join('')}…`;
}

export type Log = { info: (event: string, data?: Record<string, unknown>) => void };

/** Monday of the week containing `date`. */
export function weekStartOf(date: IsoDate): IsoDate {
  return addDays(date, -(isoWeekday(date) - 1));
}

export interface WeekPreviewRequest {
  /** The student's own date: planning starts here, never on a day already behind. */
  today: IsoDate;
  /** Any day of the week to plan; the plan runs Monday to Sunday. */
  weekOf: IsoDate;
  /** Plan only this day of the week again; the rest of the week stays. */
  day: IsoDate | null;
  mode: WeeklyPlanMode;
  /** What the student wants of the week, in their own words. */
  request: string | null;
  /**
   * Settings decided by code rather than read from words — the topics a
   * make-up plan is for, the exam a week works towards. They count as this
   * week's, under whatever the request says.
   */
  pinned?: Pick<PlanDirectives, 'pinnedTopicIds' | 'examFocusIds'> | null;
  source: 'manual' | 'auto';
  /** Epoch ms by which the model's part must be done; phrasing is dropped first. */
  deadline: number;
  /** Skip phrasing outright: titles are the templates' either way. */
  phrase: boolean;
}

export interface WeekPreview {
  /** What the screen shows; status 'empty' when there was nothing to plan. */
  response: WeeklyPlanResponse;
  /** The rows the run writes when applied, containers first. */
  rows: PlanTaskRow[];
  /** Each placed step, in the order its row follows the containers. */
  slots: PlanSlot[];
  /** The ids applying would delete. */
  removableIds: string[];
}

export interface WeekPreviewDeps {
  service: TypedClient;
  userId: string;
  env: Env;
  log: Log;
  settings: UserLlmSettings;
}

/**
 * Plans the week and records it as a preview run; nothing on the board
 * changes until the run is applied.
 */
export async function previewWeek(deps: WeekPreviewDeps, ask: WeekPreviewRequest): Promise<WeekPreview> {
  const { service, userId, env, log, settings } = deps;
  const repo = new WeeklyPlanRepository(service, userId);
  const { today, day } = ask;
  const weekStart = weekStartOf(ask.weekOf);
  const weekEnd = addDays(weekStart, 6);
  if (day !== null && (day < weekStart || day > weekEnd)) {
    throw new HttpError('bad_request', 'Seçilen gün planlanan haftanın içinde değil.');
  }
  if (day !== null && day < today) throw new HttpError('bad_request', 'Geçmiş bir gün yeniden planlanamaz.');

  const span = { from: day ?? weekStart, to: day ?? weekEnd, today };
  const [loaded, standing] = await Promise.all([
    repo.loadContext(weekStart, weekEnd, { ...span, additive: ask.mode === 'add' }),
    repo.loadStandingDirectives(),
  ]);
  let context = loaded;

  const refs: DirectiveRefs = {
    courses: context.courses,
    topics: context.topics.map((topic) => ({
      id: topic.id,
      title: topic.title,
      courseId: topic.courseId,
      weekNumber: topic.weekNumber,
    })),
    exams: context.exams.map((exam) => ({
      id: exam.id,
      courseId: exam.courseId,
      title: exam.title,
      examDate: exam.examDate,
    })),
  };

  const requestText = ask.request?.trim() || null;
  const asked = requestText
    ? await interpretRequest(requestText, refs, { weekStart, weekEnd, today }, env, log, settings, ask.deadline)
    : { thisWeek: EMPTY_DIRECTIVES, everyWeek: EMPTY_DIRECTIVES, warnings: [], addOnly: false };
  // "Diğer görevlere dokunma" is the same as choosing "Üstüne ekle": the week
  // is read again with nothing in it replaceable.
  const mode: WeeklyPlanMode = ask.mode === 'add' || asked.addOnly ? 'add' : 'replace';
  if (mode === 'add' && ask.mode !== 'add') {
    context = await repo.loadContext(weekStart, weekEnd, { ...span, additive: true });
  }
  const pinned: PlanDirectives | null =
    ask.pinned && (ask.pinned.pinnedTopicIds.length > 0 || ask.pinned.examFocusIds.length > 0)
      ? { ...EMPTY_DIRECTIVES, pinnedTopicIds: [...ask.pinned.pinnedTopicIds], examFocusIds: [...ask.pinned.examFocusIds] }
      : null;
  const thisWeek = pinned === null ? asked.thisWeek : mergeDirectives([pinned], asked.thisWeek);
  const directives = mergeDirectives([...standing.map((s) => s.directives), asked.everyWeek], thisWeek);
  const interpretation = {
    lines: [
      ...(mode === 'add' ? ['Mevcut görevlere dokunulmaz; plan yalnızca ekler.'] : []),
      ...describeDirectives(directives, refs, context.studyStyle),
    ],
    standing: describeDirectives(asked.everyWeek, refs, context.studyStyle),
    warnings: asked.warnings,
  };

  const { slots, notes } = planWeek({
    weekStart,
    today,
    topics: context.topics,
    exams: context.exams,
    generalCourses: context.generalCourses,
    commitments: context.commitments,
    classLoad: context.classLoad,
    courseClassDays: context.courseClassDays,
    capacityByWeekday: context.capacity.minutesByWeekday,
    capacitySources: Object.fromEntries(context.capacity.days.map((d) => [d.weekday, d.source])),
    blockedWeekdays: context.capacity.days.filter((d) => d.source === 'blocked').map((d) => d.weekday),
    termStartByCourse: context.termStartByCourse,
    directives,
    onlyDates: day === null ? undefined : [day],
    bookedMinutesByDate: context.booked.minutesByDate,
    bookedCardsByDate: context.booked.cardsByDate,
    sideReservedByDate: context.sideReservedByDate,
    dateBudgets: context.dateBudgets,
    reviewsOpen: context.reviewsOpen,
    studyStyle: context.studyStyle,
  });
  log.info('planned', {
    userId,
    weekStart,
    day,
    mode,
    slots: slots.length,
    topics: context.topics.length,
    removable: context.removable.ids.length,
    steered: !isEmptyDirectives(directives),
  });

  const base = {
    weekStart,
    weekEnd,
    day,
    mode,
    removed: context.removable.tasks,
    kept: context.kept,
    existing: context.existing,
    interpretation,
    notes,
    capacityByWeekday: context.capacity.minutesByWeekday,
    learnedWeekdays: context.capacity.learnedWeekdays,
  };

  // Nothing new and nothing to clear — or only old work to clear with no
  // word from the student that it should go: the week stays as it is.
  if (slots.length === 0 && (context.removable.ids.length === 0 || isEmptyDirectives(directives))) {
    return {
      response: {
        ...base,
        runId: null,
        status: 'empty',
        created: 0,
        replaced: 0,
        tasks: [],
        removed: [],
        courseMinutes: [],
      },
      rows: [],
      slots: [],
      removableIds: [],
    };
  }

  const remaining = ask.deadline - Date.now();
  const copy =
    slots.length === 0
      ? []
      : !ask.phrase || remaining < MIN_PHRASING_MS
        ? slots.map((slot) => ({ slot, ...fallbackCopy(slot) }))
        : await phrase(
            slots,
            context.studyStyle,
            { ...env, LLM_TIMEOUT_MS: Math.min(env.LLM_TIMEOUT_MS, remaining) },
            log,
            settings,
          );
  const rows = buildPlanRows(copy, context.studyStyle);
  const courseMinutes = minutesByCourse(slots);

  const runId = await repo.createRun({
    weekStart,
    weekEnd,
    day,
    mode,
    source: ask.source,
    requestText: storedRequest(requestText),
    directives,
    interpretation,
    standing: isEmptyDirectives(asked.everyWeek)
      ? null
      : { label: interpretation.standing.join(' ').slice(0, 500), directives: asked.everyWeek },
    plan: rows,
    expectedRemovals: context.removable.ids,
    summary: { tasks: slots.length, removed: context.removable.tasks, kept: context.kept, courseMinutes, notes },
  });

  return {
    response: {
      ...base,
      runId,
      status: 'preview',
      created: rows.length,
      replaced: context.removable.ids.length,
      courseMinutes,
      tasks: copy.map(({ slot, title }) => ({
        title,
        type: slot.type,
        step: slot.step,
        dueDate: slot.dueDate,
        courseLabel: slot.courseLabel,
        topicTitle: slot.topicTitle,
        estimatedMinutes: slot.estimatedMinutes,
        reason: slot.why,
      })),
    },
    rows,
    slots,
    removableIds: context.removable.ids,
  };
}

function minutesByCourse(slots: readonly PlanSlot[]): PlanCourseMinutes[] {
  const minutes = new Map<string, number>();
  for (const slot of slots) minutes.set(slot.courseLabel, (minutes.get(slot.courseLabel) ?? 0) + slot.estimatedMinutes);
  return [...minutes]
    .map(([courseLabel, total]) => ({ courseLabel, minutes: total }))
    .sort((a, b) => b.minutes - a.minutes || a.courseLabel.localeCompare(b.courseLabel));
}

/**
 * The student's words into planner settings. Unlike phrasing this is not a
 * nicety: a request that could not be read must say so, not be quietly
 * planned around as if it had never been made.
 */
async function interpretRequest(
  request: string,
  refs: DirectiveRefs,
  week: { weekStart: IsoDate; weekEnd: IsoDate; today: IsoDate },
  env: Env,
  log: Log,
  settings: UserLlmSettings,
  deadline: number,
): Promise<{ thisWeek: PlanDirectives; everyWeek: PlanDirectives; warnings: string[]; addOnly: boolean }> {
  const llm = createLlmProvider(
    // Reading the request matters more than phrasing it, which has templates to
    // fall back on: it may use everything but phrasing's least, so a slow
    // thinker is not cut off at a fixed limit the request had room for.
    { ...env, LLM_TIMEOUT_MS: Math.max(1_000, Math.min(env.LLM_TIMEOUT_MS, deadline - Date.now() - MIN_PHRASING_MS)) },
    settings.model,
    settings.apiKey,
    settings.effort,
  );
  const user = buildDirectivesPrompt(request, refs, week);
  assertPromptSize(user);
  const { data, model } = await llm.generateStructured({
    system: DIRECTIVES_SYSTEM_PROMPT,
    user,
    schema: DirectiveParseSchema,
    schemaName: 'week_directives',
    maxOutputTokens: 4_000,
  });

  const thisWeek = resolveDirectives(data.thisWeek, refs, 'thisWeek');
  const everyWeek = resolveDirectives(data.everyWeek, refs, 'everyWeek');
  const warnings = [
    ...new Set([
      ...data.unmatched.map((phrase) => sanitiseForPrompt(nameRefs(phrase, refs), 200)).filter(Boolean),
      ...thisWeek.warnings,
      ...everyWeek.warnings,
    ]),
  ].slice(0, 6);
  if (
    isEmptyDirectives(thisWeek.directives) &&
    isEmptyDirectives(everyWeek.directives) &&
    !data.addOnly &&
    warnings.length === 0
  ) {
    warnings.push('İsteğinden plana uygulanabilecek bir ayar çıkarılamadı; plan her zamanki gibi kuruldu.');
  }
  log.info('interpreted', {
    model,
    thisWeek: !isEmptyDirectives(thisWeek.directives),
    everyWeek: !isEmptyDirectives(everyWeek.directives),
    warnings: warnings.length,
  });
  return { thisWeek: thisWeek.directives, everyWeek: everyWeek.directives, warnings, addOnly: data.addOnly };
}

/** Wording is a nicety: if the model misbehaves, the templates still ship a usable plan. */
async function phrase(
  slots: PlanSlot[],
  style: StudyStyle,
  env: Env,
  log: Log,
  settings: UserLlmSettings,
): Promise<{ slot: PlanSlot; title: string; instructions: string }[]> {
  const result = slots.map((slot) => ({ slot, ...fallbackCopy(slot) }));

  try {
    const llm = createLlmProvider(env, settings.model, settings.apiKey, settings.effort);
    const { data, model } = await llm.generateStructured({
      system: systemPrompt(style),
      user: buildUserPrompt(slots),
      schema: PlanPhrasingSchema,
      schemaName: 'plan_phrasing',
    });
    let applied = 0;
    for (const item of data.tasks) {
      const target = result[item.index];
      if (!target) continue;
      // Titles stay the templates' (loopStepTitle): one name per kind of task,
      // the same in every week and on every screen. The model's wording used
      // to replace them, and no two weeks named the same step alike.
      const instructions = item.instructions.trim();
      if (instructions) target.instructions = instructions;
      applied++;
    }
    log.info('phrased', { model, applied, slots: slots.length });
  } catch (error) {
    log.info('phrasing_failed_using_templates', { message: errorMessage(error) });
  }

  return result;
}
