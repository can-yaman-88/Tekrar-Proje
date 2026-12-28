// manage_memories, manage_mistakes and manage_standing_directives: what the
// answer writes down — how the student studies, what they got wrong, and the
// rules the weekly planner follows every week.
//
// A memory is the assistant's own note, shown in the drawer, editable and
// deletable there. A mistake goes into the mistake book only when the
// student says it or confirms it. A standing rule is read into planner
// settings by the weekly plan's own reader, exactly as "her hafta …" in a
// plan request is, and described back so the student sees what it became.
import {
  type AssistantMemoryKind,
  type AssistantStep,
  type MemoryUpdatesCard,
} from '../../_shared/contracts/assistant.contract.ts';
import type { IsoDate } from '../../_shared/contracts/enums.contract.ts';
import { DirectiveParseSchema, type PlanDirectives } from '../../_shared/contracts/weekly-plan.contract.ts';
import { addDays } from '../../_shared/domain/dates.ts';
import { isModuleOpen, moduleClosedText } from '../../_shared/domain/modules.ts';
import type { StudyStyle } from '../../_shared/domain/study-style.ts';
import type { Env } from '../../_shared/env.ts';
import { HttpError } from '../../_shared/errors.ts';
import { assertPromptSize } from '../../_shared/llm/guards.ts';
import { createLlmProvider } from '../../_shared/llm/index.ts';
import type { TypedClient } from '../../_shared/supabase.ts';
import type { UserLlmSettings } from '../../_shared/user-model.ts';
import {
  buildDirectivesPrompt,
  describeDirectives,
  DIRECTIVES_SYSTEM_PROMPT,
  type DirectiveRefs,
  isEmptyDirectives,
  mergeDirectives,
  resolveDirectives,
} from '../../generate-weekly-plan/directives.ts';
import { weekStartOf } from '../../generate-weekly-plan/preview.ts';
import { resultBlock } from '../prompt.ts';
import type { StudentSnapshot } from '../snapshot.ts';
import type { ToolContext } from './context.ts';

/** As many as apply_weekly_plan_run keeps. */
const MAX_STANDING_RULES = 20;
const MAX_MEMORY_WRITES = 5;
const MAX_MISTAKE_WRITES = 8;
/** Reading a rule typed into the drawer, which the app waits on (ACTION_TIMEOUT_MS, 120 s). */
const INTERPRET_TIMEOUT_MS = 90_000;
/** Inside an answer: what reading a rule leaves for the answer's own last step. */
const INTERPRET_RESERVE_MS = 20_000;

type CardItem = MemoryUpdatesCard['items'][number];

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

const tidy = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max);

function memoryCard(ctx: ToolContext, items: CardItem[]): void {
  if (items.length === 0) return;
  ctx.answer.addCard({ type: 'memory_updates', id: ctx.answer.nextCardId('notes'), items: items.slice(0, 40) });
}

/** memoriesToSave and forgetMemoryIds. Only with write on (security report R-05): every later prompt reads them. */
export async function manageMemories(
  ctx: ToolContext,
  save: AssistantStep['memoriesToSave'],
  forget: AssistantStep['forgetMemoryIds'],
): Promise<string[]> {
  if (save.length === 0 && forget.length === 0) return [];
  const items: CardItem[] = [];
  const lines: string[] = [];
  await ctx.answer.run('manage_memories', 'Hafıza notları yazılıyor', [], async () => {
    for (const note of save.slice(0, MAX_MEMORY_WRITES)) {
      const body = tidy(note.body, 500);
      if (body.length < 2) continue;
      const known = ctx.snapshot.memories.some((memory) => memory.body.toLocaleLowerCase('tr') === body.toLocaleLowerCase('tr'));
      if (known) continue;
      const { data, error } = await ctx.service
        .from('assistant_memories')
        .insert({
          user_id: ctx.userId,
          kind: note.kind satisfies AssistantMemoryKind,
          body,
          source: 'assistant',
          source_message_id: ctx.answer.answerId,
        })
        .select('id')
        .single();
      if (error) {
        // Already noted (unique per body) or the drawer is full: said, not fatal.
        const reason = error.code === '23505' ? 'zaten kayıtlı' : error.code === '23514' ? error.message : 'yazılamadı';
        items.push({ kind: 'memory', id: null, label: body, action: 'added', note: reason });
        lines.push(`Not yazılmadı (${reason}): ${body}`);
        continue;
      }
      ctx.snapshot.memories.push({ id: data.id, kind: note.kind, body });
      items.push({ kind: 'memory', id: data.id, label: body, action: 'added', note: null });
      lines.push(`Not alındı [${ctx.handles.of('M', data.id)}]: ${body}`);
    }
    const { ids } = ctx.handles.idsOf(forget, 'M');
    if (ids.length > 0) {
      const { data, error } = await ctx.service
        .from('assistant_memories')
        .delete()
        .in('id', ids)
        .eq('user_id', ctx.userId)
        .select('id, body');
      if (error) throw dbError('forget memories', error);
      for (const row of data) {
        items.push({ kind: 'memory', id: row.id, label: row.body, action: 'removed', note: null });
        lines.push(`Unutuldu: ${row.body}`);
      }
      ctx.snapshot.memories = ctx.snapshot.memories.filter((memory) => !ids.includes(memory.id));
    }
    return { value: null, detail: `${items.length} not` };
  });
  memoryCard(ctx, items);
  if (items.length > 0) ctx.invalidate.add('memories');
  return lines.length === 0 ? [] : [resultBlock('manage_memories', lines)];
}

/** mistakesToRecord and resolveMistakeIds: the mistake book, as the student says it. */
export async function manageMistakes(
  ctx: ToolContext,
  record: AssistantStep['mistakesToRecord'],
  resolve: AssistantStep['resolveMistakeIds'],
  corrections: AssistantStep['mistakeCorrections'] = [],
): Promise<string[]> {
  if (record.length === 0 && resolve.length === 0 && corrections.length === 0) return [];
  if (!isModuleOpen(ctx.snapshot.context.hiddenModules, 'notebook')) {
    return [resultBlock('manage_mistakes', [moduleClosedText('notebook')])];
  }
  const items: CardItem[] = [];
  const lines: string[] = [];
  await ctx.answer.run('manage_mistakes', 'Hata defteri güncelleniyor', [], async () => {
    for (const entry of record.slice(0, MAX_MISTAKE_WRITES)) {
      const topicId = ctx.handles.idOf(entry.topicId, 'K');
      const taskId = ctx.handles.idOf(entry.taskId, 'T');
      const body = tidy(entry.body, 300);
      const task = taskId === null ? null : ctx.snapshot.context.tasks.find((row) => row.id === taskId);
      // A task's mistake belongs to the task's own topic.
      const topic = task?.topicId ?? topicId;
      if (topic === null || body.length < 2) {
        lines.push(`Hata kaydı atlandı: konu tanınmadı (${entry.topicId}).`);
        continue;
      }
      const duplicate = ctx.snapshot.context.openMistakes.some(
        (open) => open.topicId === topic && open.body.toLocaleLowerCase('tr') === body.toLocaleLowerCase('tr'),
      );
      if (duplicate) continue;
      const correction = entry.correction ? tidy(entry.correction, 600) : '';
      const { data, error } = await ctx.user
        .from('topic_mistakes')
        .insert({ user_id: ctx.userId, topic_id: topic, body, task_id: task?.id ?? null, ...(correction ? { correction } : {}) })
        .select('id')
        .single();
      if (error) {
        items.push({ kind: 'mistake', id: null, label: body, action: 'added', note: 'yazılamadı' });
        lines.push(`Hata kaydı yazılamadı: ${body}`);
        continue;
      }
      ctx.snapshot.context.openMistakes.push({ id: data.id, topicId: topic, body });
      items.push({ kind: 'mistake', id: data.id, label: body, action: 'added', note: null });
      lines.push(`Hata defterine yazıldı [${ctx.handles.of('H', data.id)}] (${ctx.handles.of('K', topic)}): ${body}`);
    }
    const { ids } = ctx.handles.idsOf(resolve, 'H');
    if (ids.length > 0) {
      const { data, error } = await ctx.user
        .from('topic_mistakes')
        .update({ resolved_at: new Date().toISOString() })
        .in('id', ids)
        .is('resolved_at', null)
        .select('id, body');
      if (error) throw dbError('resolve mistakes', error);
      for (const row of data) {
        items.push({ kind: 'mistake', id: row.id, label: row.body, action: 'resolved', note: null });
        lines.push(`Kapatıldı [${ctx.handles.of('H', row.id)}]: ${row.body}`);
      }
      ctx.snapshot.context.openMistakes = ctx.snapshot.context.openMistakes.filter((open) => !ids.includes(open.id));
    }
    // "Doğrusu" next to an entry: the student's own entries only (RLS), one write each.
    for (const item of corrections.slice(0, MAX_MISTAKE_WRITES)) {
      const id = ctx.handles.idOf(item.mistakeId, 'H');
      const correction = tidy(item.correction, 600);
      if (id === null || correction.length === 0) {
        lines.push(`"Doğrusu" yazılamadı: kayıt tanınmadı (${item.mistakeId}).`);
        continue;
      }
      const { data, error } = await ctx.user.from('topic_mistakes').update({ correction }).eq('id', id).select('id, body').maybeSingle();
      if (error || !data) {
        lines.push(`"Doğrusu" yazılamadı [${item.mistakeId}]${error ? `: ${error.message}` : ''}`);
        continue;
      }
      // Shown as an addition to the entry: what the card lists is the correction written next to it.
      items.push({ kind: 'mistake', id: data.id, label: tidy(`${data.body} → doğrusu: ${correction}`, 300), action: 'added', note: null });
      lines.push(`Doğrusu yazıldı [${ctx.handles.of('H', data.id)}]: ${correction}`);
    }
    return { value: null, detail: `${items.length} kayıt` };
  });
  memoryCard(ctx, items);
  if (items.length > 0) ctx.invalidate.add('mistakes');
  return lines.length === 0 ? [] : [resultBlock('manage_mistakes', lines)];
}

/** The planner's references, from what the assistant already read. */
export function directiveRefs(snapshot: StudentSnapshot): DirectiveRefs {
  return {
    courses: snapshot.context.courses.map((course) => ({
      id: course.id,
      label: snapshot.courseCodes.get(course.id) ?? course.name,
      name: course.name,
    })),
    topics: snapshot.context.topics.map((topic) => ({
      id: topic.id,
      title: topic.title,
      courseId: topic.courseId,
      weekNumber: topic.weekNumber,
    })),
    exams: snapshot.context.exams
      .filter((exam) => exam.examDate >= snapshot.today)
      .map((exam) => ({ id: exam.id, courseId: exam.courseId, title: exam.title, examDate: exam.examDate })),
  };
}

/** The planner's references, read on their own — for a rule typed into the drawer, outside an answer. */
export async function loadDirectiveRefs(user: TypedClient, today: IsoDate): Promise<DirectiveRefs> {
  const [courses, topics, exams] = await Promise.all([
    user.from('courses').select('id, name, code').order('name'),
    user
      .from('topics')
      .select('id, title, course_id, week_number')
      .eq('in_study_cycle', true)
      .order('week_number', { ascending: true, nullsFirst: false })
      .limit(300),
    user.from('exams').select('id, course_id, title, exam_date').gte('exam_date', today).order('exam_date').limit(30),
  ]);
  if (courses.error) throw dbError('load courses', courses.error);
  if (topics.error) throw dbError('load topics', topics.error);
  if (exams.error) throw dbError('load exams', exams.error);
  return {
    courses: courses.data.map((row) => ({ id: row.id, label: row.code ?? row.name, name: row.name })),
    topics: topics.data.map((row) => ({ id: row.id, title: row.title, courseId: row.course_id, weekNumber: row.week_number })),
    exams: exams.data.map((row) => ({ id: row.id, courseId: row.course_id, title: row.title, examDate: row.exam_date })),
  };
}

export interface StandingRule {
  directives: PlanDirectives;
  lines: string[];
  warnings: string[];
}

/**
 * A rule for every week, read by the weekly plan's own reader. Everything it
 * understood counts — the student asked for a standing rule — except what
 * only ever means this week: pinned topics and exam focus.
 */
export async function interpretStandingRule(
  deps: { env: Env; settings: UserLlmSettings; deadline?: number },
  text: string,
  refs: DirectiveRefs,
  today: IsoDate,
  /** What the steps are called when the rule is read back. */
  studyStyle: StudyStyle,
): Promise<StandingRule> {
  const weekStart = weekStartOf(today);
  // Inside an answer, what the answer has left; from the drawer, what the app waits.
  const timeoutMs = deps.deadline === undefined
    ? Math.min(deps.env.LLM_TIMEOUT_MS, INTERPRET_TIMEOUT_MS)
    : deps.deadline - Date.now() - INTERPRET_RESERVE_MS;
  const llm = createLlmProvider(
    { ...deps.env, LLM_TIMEOUT_MS: Math.max(1_000, timeoutMs) },
    deps.settings.model,
    deps.settings.apiKey,
    deps.settings.effort,
  );
  const user = buildDirectivesPrompt(`Her hafta: ${text}`, refs, { weekStart, weekEnd: addDays(weekStart, 6), today });
  assertPromptSize(user);
  const { data } = await llm.generateStructured({
    system: DIRECTIVES_SYSTEM_PROMPT,
    user,
    schema: DirectiveParseSchema,
    schemaName: 'standing_directive',
    maxOutputTokens: 4_000,
  });
  const everyWeek = resolveDirectives(data.everyWeek, refs, 'everyWeek');
  const thisWeek = resolveDirectives(data.thisWeek, refs, 'thisWeek');
  const directives = mergeDirectives([everyWeek.directives], {
    ...thisWeek.directives,
    pinnedTopicIds: [],
    examFocusIds: [],
  });
  const warnings = [...new Set([...data.unmatched, ...everyWeek.warnings, ...thisWeek.warnings])].slice(0, 6);
  return { directives, lines: describeDirectives(directives, refs, studyStyle), warnings };
}

/** Saves a standing rule the planner will follow; refuses past the limit, like apply_weekly_plan_run. */
export async function saveStandingRule(
  service: TypedClient,
  userId: string,
  label: string,
  directives: PlanDirectives,
  sourceMessageId: string | null,
): Promise<string> {
  const { count, error: countError } = await service
    .from('plan_standing_directives')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  if (countError) throw dbError('count standing directives', countError);
  if ((count ?? 0) >= MAX_STANDING_RULES) {
    throw new HttpError('conflict', `En fazla ${MAX_STANDING_RULES} kalıcı talimat tutulabiliyor; önce eskilerden birini sil.`);
  }
  const { data, error } = await service
    .from('plan_standing_directives')
    .insert({ user_id: userId, label: tidy(label, 500), directives, source_message_id: sourceMessageId })
    .select('id')
    .single();
  if (error) throw dbError('save standing directive', error);
  return data.id;
}

/** standingDirectives and removeDirectiveIds. */
export async function manageDirectives(
  ctx: ToolContext,
  add: AssistantStep['standingDirectives'],
  remove: AssistantStep['removeDirectiveIds'],
  /** Rules already in the planner's own terms: kept as they are, no model reads them. */
  ready: readonly { label: string; directives: PlanDirectives }[] = [],
): Promise<string[]> {
  if (add.length === 0 && remove.length === 0 && ready.length === 0) return [];
  const items: CardItem[] = [];
  const lines: string[] = [];
  await ctx.answer.run('manage_standing_directives', 'Kalıcı plan kuralları güncelleniyor', [], async () => {
    for (const rule of ready) {
      const known = ctx.snapshot.directives.find((row) => row.label === rule.label);
      if (known) {
        lines.push(`Bu kural zaten kayıtlı [${ctx.handles.of('P', known.id)}]: ${rule.label}`);
        continue;
      }
      const id = await saveStandingRule(ctx.service, ctx.userId, rule.label, rule.directives, ctx.answer.answerId);
      ctx.snapshot.directives.push({ id, label: rule.label });
      items.push({ kind: 'directive', id, label: rule.label, action: 'added', note: null });
      lines.push(`Kalıcı kural eklendi [${ctx.handles.of('P', id)}]: ${rule.label}`);
    }
    const refs = directiveRefs(ctx.snapshot);
    for (const rule of add.slice(0, 3)) {
      const text = tidy(rule.request, 500);
      if (text.length < 3) continue;
      try {
        const reading = await interpretStandingRule(ctx, text, refs, ctx.today, ctx.snapshot.context.studyStyle);
        if (isEmptyDirectives(reading.directives)) {
          items.push({ kind: 'directive', id: null, label: text, action: 'added', note: 'plana çevrilemedi' });
          lines.push(`Kalıcı kural kaydedilmedi; plana uygulanabilecek bir ayar çıkmadı: ${text}`, ...reading.warnings);
          continue;
        }
        const id = await saveStandingRule(ctx.service, ctx.userId, text, reading.directives, ctx.answer.answerId);
        ctx.snapshot.directives.push({ id, label: text });
        items.push({ kind: 'directive', id, label: text, action: 'added', note: null });
        lines.push(
          `Kalıcı kural eklendi [${ctx.handles.of('P', id)}]: ${text}`,
          ...reading.lines.map((line) => `  ${line}`),
          ...reading.warnings.map((warning) => `  Uygulanamayan: ${warning}`),
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        items.push({ kind: 'directive', id: null, label: text, action: 'added', note: reason.slice(0, 200) });
        lines.push(`Kalıcı kural kaydedilemedi (${reason}): ${text}`);
      }
    }
    const { ids } = ctx.handles.idsOf(remove, 'P');
    if (ids.length > 0) {
      const { data, error } = await ctx.service
        .from('plan_standing_directives')
        .delete()
        .in('id', ids)
        .eq('user_id', ctx.userId)
        .select('id, label');
      if (error) throw dbError('remove standing directives', error);
      for (const row of data) {
        items.push({ kind: 'directive', id: row.id, label: row.label, action: 'removed', note: null });
        lines.push(`Kalıcı kural silindi: ${row.label}`);
      }
      ctx.snapshot.directives = ctx.snapshot.directives.filter((rule) => !ids.includes(rule.id));
    }
    return { value: null, detail: `${items.length} kural` };
  });
  memoryCard(ctx, items);
  if (items.length > 0) {
    ctx.invalidate.add('directives');
    ctx.invalidate.add('weekly-plan');
  }
  return lines.length === 0 ? [] : [resultBlock('manage_standing_directives', lines)];
}

