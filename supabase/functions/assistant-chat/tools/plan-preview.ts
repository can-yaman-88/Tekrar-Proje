// preview_study_plan: a plan shown, nothing written.
//
//   week, day, recovery  the weekly planner's own preview (generate-weekly-
//                        plan/preview.ts), recorded as a weekly_plan_runs
//                        preview — the run the weekly plan screen would
//                        have made, applied and undone the same way. A
//                        recovery plan is a week with its topics pinned.
//   exam_sprint          the check-in engine's sprint for the exam, planned
//                        without writing: "Uygula" runs it as a "/" report.
//
// Every preview becomes a plan diff card: green added, red removed.
import type {
  AssistantStep,
  CheckinProposal,
  PlanDiffAdded,
  PlanDiffCard,
  PlanDiffParams,
} from '../../_shared/contracts/assistant.contract.ts';
import { EMPTY_CHECKIN_PROPOSAL } from '../../_shared/contracts/assistant.contract.ts';
import type { IsoDate, StudyStep } from '../../_shared/contracts/enums.contract.ts';
import { CRAM_WINDOW_DAYS, EVE_MINUTES, MIXED_SET_OFFSETS } from '../../_shared/domain/cram-plan.ts';
import { addDays, diffInDays } from '../../_shared/domain/dates.ts';
import { studyStepOf } from '../../_shared/domain/week-shape.ts';
import { dayName } from '../../daily-checkin/format.ts';
import { previewWeek, weekStartOf } from '../../generate-weekly-plan/preview.ts';
import { resultBlock } from '../prompt.ts';
import { dryRun, type EngineDeps } from './checkin-engine.ts';
import { type ToolContext, minutesLabel } from './context.ts';

/** apply_weekly_plan_run refuses a preview older than this. */
const PREVIEW_LIFETIME_MS = 60 * 60_000;
/** Reading the request and planning; less than this left, and no preview is started. */
const MIN_PREVIEW_MS = 20_000;
const MAX_WEEKS_AHEAD = 2;
const MAX_ROWS = 200;

export type PlanPreviewRequest = AssistantStep['planPreviews'][number];

const KIND_TITLE = {
  week: 'Haftalık plan',
  day: 'Günün planı',
  exam_sprint: 'Sınav planı',
  recovery: 'Telafi planı',
} as const;

/** A handle as the model writes it in running text: "K61", "[T48]", "C5'in". */
const HANDLE_IN_TEXT = /\[?\b([TKDSHFEPMQCNZG][1-9][0-9]{0,4})\b\]?/g;

/**
 * The request in names, not handles. The weekly planner's reader has handles
 * of its own — C a course, T a topic, E an exam — so the assistant's "K61"
 * went unread ("K61 listede bulunamadı") and its "T48" or "C5" named some
 * other row. A handle that names nothing the planner knows is dropped rather
 * than misread.
 */
export function spellOutHandles(text: string, ctx: Pick<ToolContext, 'handles' | 'snapshot'>): string {
  const { tasks, topics, exams, courses } = ctx.snapshot.context;
  const nameOf = (prefix: string, id: string): string | null => {
    if (prefix === 'K') return topics.find((row) => row.id === id)?.title ?? null;
    if (prefix === 'T') return tasks.find((row) => row.id === id)?.title ?? null;
    if (prefix === 'S') return exams.find((row) => row.id === id)?.title ?? null;
    if (prefix === 'D') {
      const course = courses.find((row) => row.id === id);
      return course ? (ctx.snapshot.courseCodes.get(id) ?? course.name) : null;
    }
    return null;
  };
  return text
    .replace(HANDLE_IN_TEXT, (_match, handle: string) => {
      const row = ctx.handles.kindOf(handle);
      const name = row ? nameOf(row.prefix, row.id) : null;
      return name ? `"${name}"` : '';
    })
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** A weekly preview's span and what code pins on it, from the model's handles and CALENDAR numbers. */
export function weeklyAsk(
  ctx: Pick<ToolContext, 'today' | 'handles' | 'snapshot'>,
  request: PlanPreviewRequest,
): { params: PlanDiffParams; problem: string | null } {
  const { today, handles } = ctx;
  const examId = handles.idOf(request.examId, 'S');
  const pinned = handles.idsOf(request.topicIds, 'K').ids.slice(0, 20);
  const words = request.request === null ? null : spellOutHandles(request.request, ctx) || null;
  if (request.kind === 'day') {
    const ahead = Math.min(14, Math.max(0, Math.round(request.daysAhead ?? 0)));
    const day = addDays(today, ahead);
    return {
      params: { weekStart: weekStartOf(day), day, request: words, pinnedTopicIds: [], examFocusIds: examId ? [examId] : [] },
      problem: null,
    };
  }
  if (request.kind === 'recovery') {
    return {
      params: { weekStart: weekStartOf(today), day: null, request: words, pinnedTopicIds: pinned, examFocusIds: [] },
      problem: pinned.length === 0 ? 'Telafi planı için konu (K…) gerekli.' : null,
    };
  }
  const offset = Math.min(MAX_WEEKS_AHEAD, Math.max(0, Math.round(request.weekOffset ?? 0)));
  return {
    params: {
      weekStart: addDays(weekStartOf(today), offset * 7),
      day: null,
      request: words,
      pinnedTopicIds: [],
      examFocusIds: examId ? [examId] : [],
    },
    problem: null,
  };
}

/** What a weekly preview needs, inside an answer or behind a card's button. */
export type WeeklyPreviewDeps = Pick<ToolContext, 'service' | 'userId' | 'env' | 'log' | 'settings' | 'today' | 'deadline'>;

/** The weekly planner's preview as a plan diff card; null when the week has nothing to change. */
export async function weeklyPreviewCard(
  ctx: WeeklyPreviewDeps,
  cardId: string,
  kind: PlanDiffCard['kind'],
  params: PlanDiffParams,
  mode: 'replace' | 'add',
): Promise<{ card: PlanDiffCard | null; notes: string[]; warnings: string[] }> {
  const preview = await previewWeek(
    { service: ctx.service, userId: ctx.userId, env: ctx.env, log: ctx.log, settings: ctx.settings },
    {
      today: ctx.today,
      weekOf: params.weekStart,
      day: params.day,
      mode,
      request: params.request,
      pinned: { pinnedTopicIds: params.pinnedTopicIds, examFocusIds: params.examFocusIds },
      source: 'manual',
      deadline: ctx.deadline - 10_000,
      phrase: false,
    },
  );
  const { response } = preview;
  if (response.runId === null) {
    return { card: null, notes: response.notes, warnings: response.interpretation.warnings };
  }

  // Rows are containers first, then one row per slot in the slots' order.
  const containers = new Set(preview.rows.flatMap((row) => (row.parent_task_id === null ? [] : [row.parent_task_id])));
  const stepRows = preview.rows.filter((row) => !containers.has(row.id));
  const slotOf = new Map(stepRows.map((row, index) => [row.id, preview.slots[index]]));
  const topicLabel = new Map(preview.slots.map((slot) => [slot.topicId, { course: slot.courseLabel, title: slot.topicTitle }]));
  const added: PlanDiffAdded[] = preview.rows.slice(0, MAX_ROWS).map((row) => {
    const slot = slotOf.get(row.id);
    const label = topicLabel.get(row.topic_id);
    return {
      key: row.id,
      parentKey: row.parent_task_id,
      title: row.title,
      type: row.type,
      step: slot?.step ?? null,
      dueDate: row.due_date,
      courseLabel: label?.course ?? '',
      topicId: row.topic_id,
      topicTitle: label?.title ?? '',
      minutes: row.estimated_minutes,
      reason: row.plan_reason ?? '',
    };
  });
  const from = params.day ?? (params.weekStart < ctx.today ? ctx.today : params.weekStart);
  const to = params.day ?? addDays(params.weekStart, 6);
  return {
    card: {
      type: 'plan_diff',
      id: cardId,
      source: 'weekly_run',
      kind,
      title: `${KIND_TITLE[kind]} · ${params.day ? dayName(params.day) : `${dayName(from)} – ${dayName(to)}`}`,
      status: 'preview',
      runId: response.runId,
      examId: params.examFocusIds[0] ?? null,
      params,
      proposal: null,
      dailyLogId: null,
      mode: response.mode,
      from,
      to,
      expiresAt: new Date(Date.now() + PREVIEW_LIFETIME_MS).toISOString(),
      added,
      moved: [],
      removed: response.removed.slice(0, MAX_ROWS).map((task) => ({
        taskId: null,
        title: task.title,
        dueDate: task.dueDate,
        courseLabel: task.courseLabel,
      })),
      keptCount: response.kept,
      courseMinutes: response.courseMinutes,
      notes: response.notes,
      interpretation: response.interpretation,
      error: null,
    },
    notes: response.notes,
    warnings: response.interpretation.warnings,
  };
}

/**
 * The exam sprint, planned by the check-in engine without writing: what
 * "Uygula" will run. replace swaps the sprint's own untouched tasks for the
 * new plan (a task it would write again as it is stays); add keeps every task
 * already there and adds only what is missing.
 */
export async function sprintPreviewCard(
  ctx: ToolContext,
  examId: string,
  mode: 'replace' | 'add' = 'replace',
): Promise<{ card: PlanDiffCard | null; notes: string[]; kept: number }> {
  const exam = ctx.snapshot.context.exams.find((row) => row.id === examId);
  if (!exam) return { card: null, notes: ['Sınav bulunamadı.'], kept: 0 };
  const changes: CheckinProposal = { ...EMPTY_CHECKIN_PROPOSAL, examPlans: [{ examId, keepExisting: mode === 'add' }] };
  const label = `${exam.title} için sınav planı`;
  const deps: EngineDeps = { service: ctx.service, user: ctx.user, userId: ctx.userId };
  const run = await dryRun(deps, ctx.today, changes, label);
  const kept = run.plan.schedule.examPlans.find((plan) => plan.examId === examId)?.kept ?? 0;
  const sprint = run.plan.newTasks.filter((task) => task.source === 'exam_cram');
  // A plan that only takes old work away is not what was asked for.
  if (sprint.length === 0) return { card: null, notes: run.plan.notes, kept };

  const topics = new Map(run.context.topics.map((topic) => [topic.id, topic]));
  const courseCode = (courseId: string, fallback: string) => ctx.snapshot.courseCodes.get(courseId) ?? fallback;
  const taskById = new Map(run.tasks.map((task) => [task.id, task]));
  const added: PlanDiffAdded[] = sprint.slice(0, MAX_ROWS).map((task) => {
    const topic = topics.get(task.topic_id);
    const step: StudyStep | null = task.parent_task_id === null ? studyStepOf(task.type) : null;
    return {
      key: task.id,
      parentKey: task.parent_task_id,
      title: task.title,
      type: task.type,
      step,
      dueDate: task.due_date,
      courseLabel: topic ? courseCode(topic.courseId, topic.courseName) : '',
      topicId: task.topic_id,
      topicTitle: topic?.title ?? '',
      minutes: task.estimated_minutes,
      reason: `${exam.title} için son ${CRAM_WINDOW_DAYS} gün planı`,
    };
  });
  const removed = run.plan.taskRemovals.slice(0, MAX_ROWS).flatMap((removal) => {
    const task = taskById.get(removal.task_id);
    if (!task) return [];
    const topic = topics.get(task.topicId);
    return [
      {
        taskId: task.id,
        title: task.title,
        dueDate: task.dueDate,
        courseLabel: topic ? courseCode(topic.courseId, topic.courseName) : '',
      },
    ];
  });
  const minutes = new Map<string, number>();
  for (const row of added) if (row.minutes !== null) minutes.set(row.courseLabel, (minutes.get(row.courseLabel) ?? 0) + row.minutes);
  const open = run.tasks.filter(
    (task) =>
      (task.status === 'pending' || task.status === 'in_progress') &&
      task.dueDate >= ctx.today &&
      task.dueDate <= exam.examDate &&
      !run.plan.taskRemovals.some((removal) => removal.task_id === task.id),
  ).length;
  return {
    card: {
      type: 'plan_diff',
      id: ctx.answer.nextCardId('plan'),
      source: 'exam_cram',
      kind: 'exam_sprint',
      title: `${exam.title} · sınav planı`,
      status: 'preview',
      runId: null,
      examId,
      params: null,
      proposal: { reportDate: ctx.today, changes },
      dailyLogId: null,
      // "Üstüne ekler" only when it really takes nothing away.
      mode: removed.length > 0 ? 'replace' : 'add',
      from: ctx.today,
      to: exam.examDate,
      expiresAt: new Date(Date.now() + PREVIEW_LIFETIME_MS).toISOString(),
      added,
      moved: [],
      removed,
      keptCount: open,
      courseMinutes: [...minutes].map(([courseLabel, total]) => ({ courseLabel, minutes: total })),
      notes: run.plan.notes,
      interpretation: {
        lines: [
          `Son ${CRAM_WINDOW_DAYS} gün: en zayıf konu önce, karışık setlerle; sınav planının kendi görevleri dışında hiçbir şeye dokunulmaz.`,
          ...(mode === 'add'
            ? ['Mevcut görevlerin hepsi yerinde kalır; yalnızca eksik adımlar eklenir.']
            : removed.length > 0
              ? ['Başlanmamış eski sınav planı görevleri yenileriyle değişir.']
              : []),
          ...(kept > 0 ? [`${kept} görev zaten planda; olduğu gibi kalır.`] : []),
        ],
        standing: [],
        warnings: [],
      },
      error: null,
    },
    notes: run.plan.notes,
    kept,
  };
}

/** What a card shows, told to the model in a few lines. */
function describeForModel(ctx: ToolContext, card: PlanDiffCard): string[] {
  const byDay = new Map<IsoDate, number>();
  for (const row of card.added) if (row.parentKey === null) byDay.set(row.dueDate, (byDay.get(row.dueDate) ?? 0) + 1);
  return [
    `${card.title}: +${card.added.filter((row) => row.parentKey === null).length} kart, −${card.removed.length} görev, ` +
      `${card.keptCount} mevcut iş olduğu gibi kalır. Önizleme kartı gösterildi; öğrenci Uygula'ya basana kadar hiçbir şey yazılmadı.`,
    `Günlere göre yeni kart: ${[...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, count]) => `${dayName(day)} ${count}`).join(', ') || '-'}`,
    `Derslere göre süre: ${card.courseMinutes.map((row) => `${row.courseLabel} ${minutesLabel(row.minutes)}`).join(', ') || '-'}`,
    ...card.interpretation.lines.map((text) => `Anlaşılan: ${text}`),
    ...card.interpretation.warnings.map((text) => `Uygulanamayan: ${text}`),
    // The planner adds work; it never moves a task. Wishes about the board as it stands land here.
    ...(card.interpretation.warnings.length > 0 && card.source === 'weekly_run'
      ? [
          'Haftalık planlayıcı yeni iş koyar (replace modunda yalnızca kendi başlanmamış görevlerini yeniler); ' +
            'öğrencinin mevcut görevlerini taşıyamaz ve ona belirli bir iş yazdırılamaz. Uygulanamayanlarda ' +
            'taşıma, dağıtma, bir günü boşaltma ya da hafifletme varsa planı yeniden önizleme: görev değişiklikleriyle ' +
            'yap (dayClearances + spreadFromDaysAhead, taskReschedules, dayLoads). Belirli bir iş (bir konunun ' +
            'tekrarı, N soru, karışık set, döngü adımı) isteniyorsa addWork ile ekle.',
        ]
      : []),
    ...(card.source === 'exam_cram' ? sprintRules(ctx, card) : []),
    ...card.notes.map((text) => `Not: ${text}`),
    ...(card.examId ? [`Sınav: ${ctx.handles.of('S', card.examId)}`] : []),
  ];
}

/**
 * What the sprint will never do on its own, so the next step does not ask
 * for the same plan again hoping for more: told with every sprint result.
 */
function sprintRules(ctx: Pick<ToolContext, 'today' | 'snapshot'>, card: Pick<PlanDiffCard, 'examId' | 'added' | 'removed'>): string[] {
  const exam = ctx.snapshot.context.exams.find((row) => row.id === card.examId);
  const daysLeft = exam ? diffInDays(ctx.today, exam.examDate) : null;
  const sets = card.added.filter((row) => row.parentKey === null && row.type === 'mock_exam').length;
  return [
    `Sınav planının kuralları: sınav arifesi en çok ${minutesLabel(EVE_MINUTES)}; karışık set yalnızca sınavdan ` +
      `${MIXED_SET_OFFSETS.join(' ve ')} gün önceye konur${daysLeft !== null ? ` (sınava ${daysLeft} gün var)` : ''}` +
      `${sets === 0 ? '; bu planda karışık set yok' : ''}. Aynı sınav planını yeniden önizlemek aynı sonucu verir.`,
    'Öğrenci bunun üstüne iş isterse (ek tekrar, N soru, karışık set) addWork ile ekle; mevcutlara dokunmadan ' +
      'yeni bir sınav planı isterse planPreviews exam_sprint mode add.',
    ...(card.removed.length > 0
      ? ['Bu önizleme başlanmamış eski sınav planı görevlerini kaldırır; öğrenci mevcutları korumak istiyorsa mode add ile iste.']
      : []),
  ];
}

/** Every preview the step asked for, each once per answer. */
export async function previewPlans(
  ctx: ToolContext,
  requests: readonly PlanPreviewRequest[],
  done: Set<string>,
): Promise<string[]> {
  const blocks: string[] = [];
  for (const request of requests.slice(0, 2)) {
    // A sprint reads only its exam and its mode: worded differently, it is still the same plan.
    const key =
      request.kind === 'exam_sprint'
        ? `preview:exam_sprint:${ctx.handles.idOf(request.examId, 'S') ?? request.examId}:${request.mode}`
        : `preview:${JSON.stringify(request)}`;
    if (done.has(key)) {
      blocks.push(resultBlock('preview_study_plan', ['Bu önizleme bu cevapta zaten yapıldı; kart yukarıda.']));
      continue;
    }
    done.add(key);
    if (ctx.deadline - Date.now() < MIN_PREVIEW_MS) {
      blocks.push(resultBlock('preview_study_plan', ['Önizleme için süre kalmadı; öğrenciye yeniden istemesini söyle.']));
      continue;
    }
    try {
      const lines = await ctx.answer.run(
        'preview_study_plan',
        `${KIND_TITLE[request.kind]} önizleniyor`,
        [request.examId, ...request.topicIds].filter((ref): ref is string => !!ref),
        async () => {
          if (request.kind === 'exam_sprint') {
            const examId = ctx.handles.idOf(request.examId, 'S');
            if (examId === null) return { value: ['Sınav planı için EXAMS listesinden bir sınav (S…) gerekli.'], detail: 'sınav yok', tone: 'warning' as const };
            const exam = ctx.snapshot.context.exams.find((row) => row.id === examId);
            const daysLeft = exam ? diffInDays(ctx.today, exam.examDate) : -1;
            if (exam && daysLeft > CRAM_WINDOW_DAYS) {
              return {
                value: [
                  `${ctx.handles.of('S', examId)} ${daysLeft} gün sonra; sınav planı son ${CRAM_WINDOW_DAYS} güne kurulur. ` +
                    'Şimdilik planPreviews kind week ve examId ile bir hafta planı öner.',
                ],
                detail: `${daysLeft} gün var`,
                tone: 'warning' as const,
              };
            }
            const { card, notes, kept } = await sprintPreviewCard(ctx, examId, request.mode);
            if (!card) {
              return {
                value: [
                  kept > 0
                    ? `Sınav planı zaten yerinde: ${kept} görevi planda, eklenecek yeni adım çıkmadı. Kart gösterilmedi.`
                    : 'Sınav planına eklenecek adım çıkmadı. Kart gösterilmedi.',
                  ...notes.map((n) => `Not: ${n}`),
                  ...sprintRules(ctx, { examId, added: [], removed: [] }),
                ],
                detail: kept > 0 ? 'zaten planda' : 'boş',
                tone: 'warning' as const,
              };
            }
            ctx.answer.addCard(card);
            return { value: describeForModel(ctx, card), detail: `+${card.added.length} görev`, refs: [ctx.handles.of('S', examId)] };
          }
          const { params, problem } = weeklyAsk(ctx, request);
          if (problem) return { value: [problem], detail: problem, tone: 'warning' as const };
          const { card, notes, warnings } = await weeklyPreviewCard(ctx, ctx.answer.nextCardId('plan'), request.kind, params, request.mode);
          if (!card) {
            return {
              value: ['Plan boş çıktı: bu aralıkta eklenecek ya da değişecek iş yok.', ...[...notes, ...warnings].map((n) => `Not: ${n}`)],
              detail: 'boş',
              tone: 'warning' as const,
            };
          }
          ctx.answer.addCard(card);
          ctx.invalidate.add('weekly-plan');
          return { value: describeForModel(ctx, card), detail: `+${card.added.length} görev, −${card.removed.length}` };
        },
      );
      blocks.push(resultBlock('preview_study_plan', lines));
    } catch (error) {
      // "Database error during …" says where, not why: the database's own words go to the log.
      const cause = error instanceof Error ? (error.cause as { code?: unknown; message?: unknown } | undefined) : undefined;
      ctx.log.error('plan_preview_failed', {
        kind: request.kind,
        message: error instanceof Error ? error.message : String(error),
        causeCode: typeof cause?.code === 'string' ? cause.code : undefined,
        cause: typeof cause?.message === 'string' ? cause.message.slice(0, 500) : undefined,
      });
      blocks.push(resultBlock('preview_study_plan', [`Önizleme yapılamadı: ${error instanceof Error ? error.message : String(error)}`]));
    }
  }
  return blocks;
}
