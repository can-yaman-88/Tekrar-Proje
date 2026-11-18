// request_exam_scope, update_exam_topics and set_term_week: what an exam
// covers and which week of the term it is — the two facts a plan for an exam
// cannot be made without, and the two the assistant asks for instead of
// guessing.
//
// The scope is written by set_exam_topics, as the exam screen writes it, and
// the card keeps what was there before so "Geri al" can put it back. The
// teaching week is a course's term start (termStartFor), as Settings writes it.
import type {
  AssistantStep,
  ExamScopeAnswer,
  ExamScopePickerCard,
} from '../../_shared/contracts/assistant.contract.ts';
import { diffInDays } from '../../_shared/domain/dates.ts';
import { teachingWeekOf, termStartFor } from '../../_shared/domain/term.ts';
import { HttpError } from '../../_shared/errors.ts';
import { resultBlock } from '../prompt.ts';
import { type ToolContext } from './context.ts';

const MAX_WEEK = 30;

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

interface CourseTopic {
  id: string;
  title: string;
  week: number | null;
  position: number;
  inCycle: boolean;
}

/** A course's topics in syllabus order, and the topics an exam covers now. */
async function scopeState(ctx: ToolContext, examId: string, courseId: string) {
  const [topics, links] = await Promise.all([
    ctx.user
      .from('topics')
      .select('id, title, week_number, position, in_study_cycle')
      .eq('course_id', courseId)
      .order('week_number', { ascending: true, nullsFirst: false })
      .order('position', { ascending: true })
      .limit(300),
    ctx.user.from('exam_topics').select('topic_id').eq('exam_id', examId),
  ]);
  if (topics.error) throw dbError('load course topics', topics.error);
  if (links.error) throw dbError('load exam topics', links.error);
  const courseTopics: CourseTopic[] = topics.data.map((row) => ({
    id: row.id,
    title: row.title,
    week: row.week_number,
    position: row.position,
    inCycle: row.in_study_cycle,
  }));
  return { topics: courseTopics, current: links.data.map((row) => row.topic_id) };
}

function examOf(ctx: ToolContext, examId: string) {
  return ctx.snapshot.context.exams.find((exam) => exam.id === examId) ?? null;
}

function courseName(ctx: ToolContext, courseId: string): string {
  return ctx.snapshot.context.courses.find((course) => course.id === courseId)?.name ?? '';
}

/** The exam scope picker: the course's topics in syllabus order, the current scope ticked. */
export async function askExamScopes(
  ctx: ToolContext,
  questions: AssistantStep['examScopeQuestions'],
): Promise<string[]> {
  const blocks: string[] = [];
  const asked = new Set<string>();
  for (const question of questions.slice(0, 3)) {
    const examId = ctx.handles.idOf(question.examId, 'S');
    const exam = examId === null ? null : examOf(ctx, examId);
    if (!exam || asked.has(exam.id)) {
      if (!exam) blocks.push(resultBlock('request_exam_scope', [`${question.examId}: EXAMS listesinde böyle bir sınav yok.`]));
      continue;
    }
    asked.add(exam.id);
    const handle = ctx.handles.of('S', exam.id);
    const lines = await ctx.answer.run('request_exam_scope', `${handle} için konu seçici hazırlanıyor`, [handle], async () => {
      const { topics, current } = await scopeState(ctx, exam.id, exam.courseId);
      const termWeek = ctx.snapshot.state.termWeek[exam.courseId] ?? null;
      const card: ExamScopePickerCard = {
        type: 'exam_scope_picker',
        id: ctx.answer.nextCardId('scope'),
        reason: question.reason,
        exam: {
          id: exam.id,
          handle,
          title: exam.title,
          date: exam.examDate,
          daysLeft: diffInDays(ctx.today, exam.examDate),
          courseId: exam.courseId,
          courseName: courseName(ctx, exam.courseId),
        },
        currentWeek: termWeek,
        topics: topics
          .filter((topic) => topic.inCycle || current.includes(topic.id))
          .slice(0, 200)
          .map((topic) => ({
            id: topic.id,
            handle: ctx.handles.of('K', topic.id),
            title: topic.title,
            week: topic.week,
            position: topic.position,
            selected: current.includes(topic.id),
          })),
      };
      ctx.answer.addCard(card);
      return {
        value: [
          `${handle} ${exam.title} için konu seçici kartı gösterildi (${card.topics.length} konu, ${current.length} tanesi seçili). ` +
            'Öğrenci seçtiğinde cevabı yeni bir mesajla gelir; şimdi cevabında soruyu kendi sözlerinle sor.',
        ],
        detail: `${card.topics.length} konu`,
      };
    });
    blocks.push(resultBlock('request_exam_scope', lines));
  }
  return blocks;
}

/** Writes one exam's scope and shows what changed; "Geri al" sets the old list back. */
async function writeScope(
  ctx: ToolContext,
  exam: { id: string; courseId: string; title: string },
  topicIds: readonly string[],
  previous: readonly string[],
  weeks: { from: number | null; until: number | null } | null,
  titles: ReadonlyMap<string, string>,
): Promise<string> {
  const { error } = await ctx.user.rpc('set_exam_topics', { p_exam_id: exam.id, p_topic_ids: [...topicIds] });
  if (error) throw new HttpError('bad_request', error.message, { cause: error });
  ctx.answer.addCard({
    type: 'exam_scope_set',
    id: ctx.answer.nextCardId('scope-set'),
    examId: exam.id,
    examTitle: exam.title,
    weeks,
    topicTitles: topicIds.map((id) => titles.get(id) ?? '').slice(0, 200),
    topicIds: [...topicIds].slice(0, 200),
    previousTopicIds: [...previous].slice(0, 200),
    status: 'set',
  });
  // The next step sees the exam with its scope, and can plan from it.
  (ctx.snapshot.state.examTopics as Record<string, readonly string[]>)[exam.id] = [...topicIds];
  ctx.invalidate.add('exams');
  ctx.invalidate.add('topics');
  return `${ctx.handles.of('S', exam.id)} ${exam.title} artık ${topicIds.length} konuyu kapsıyor: ${topicIds.map((id) => ctx.handles.of('K', id)).join(', ')}.`;
}

/** "Vize 1 ilk beş haftayı kapsıyor": weeks and named topics into the exam's list. */
export async function setExamScopes(ctx: ToolContext, scopes: AssistantStep['examScopes']): Promise<string[]> {
  const lines: string[] = [];
  const done = new Set<string>();
  for (const scope of scopes.slice(0, 5)) {
    const examId = ctx.handles.idOf(scope.examId, 'S');
    const exam = examId === null ? null : examOf(ctx, examId);
    if (!exam || done.has(exam.id)) {
      if (!exam) lines.push(`${scope.examId}: EXAMS listesinde böyle bir sınav yok.`);
      continue;
    }
    done.add(exam.id);
    const handle = ctx.handles.of('S', exam.id);
    try {
      const line = await ctx.answer.run('update_exam_topics', `${handle} kapsamı yazılıyor`, [handle], async () => {
        const { topics, current } = await scopeState(ctx, exam.id, exam.courseId);
        const from = scope.fromWeek ?? (scope.untilWeek === null ? null : 1);
        const until = scope.untilWeek ?? from;
        const byWeeks =
          from === null
            ? []
            : topics.filter((topic) => topic.inCycle && topic.week !== null && topic.week >= from && topic.week <= (until ?? from));
        const named = ctx.handles.idsOf(scope.topicIds, 'K').ids.filter((id) => topics.some((topic) => topic.id === id));
        const chosen = [...new Set([...byWeeks.map((topic) => topic.id), ...named])];
        const next = scope.replace ? chosen : [...new Set([...current, ...chosen])];
        if (next.length === 0) {
          return {
            value: `${handle}: bu haftalarda ya da adlarda dersin bir konusu bulunamadı; kapsam değişmedi.`,
            detail: 'konu bulunamadı',
            tone: 'warning' as const,
          };
        }
        const titles = new Map(topics.map((topic) => [topic.id, topic.title]));
        const text = await writeScope(ctx, exam, next, current, from === null ? null : { from, until }, titles);
        return { value: text, detail: `${next.length} konu`, refs: next.slice(0, 20).map((id) => ctx.handles.of('K', id)) };
      });
      lines.push(line);
    } catch (error) {
      lines.push(`${handle} kapsamı yazılamadı: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return lines.length === 0 ? [] : [resultBlock('update_exam_topics', lines)];
}

/** The picker's answer: the student's own ticks, and the term week when the card asked for it. */
export async function applyExamScopeAnswer(
  ctx: ToolContext,
  answer: ExamScopeAnswer,
  picker: ExamScopePickerCard,
): Promise<string[]> {
  const lines: string[] = [];
  const exam = { id: picker.exam.id, courseId: picker.exam.courseId, title: picker.exam.title };
  if (answer.currentWeek !== null) {
    lines.push(...(await setTermWeek(ctx, [exam.courseId], answer.currentWeek)));
  }
  const handle = ctx.handles.of('S', exam.id);
  try {
    const line = await ctx.answer.run('update_exam_topics', `${handle} için seçilen konular yazılıyor`, [handle], async () => {
      const { topics, current } = await scopeState(ctx, exam.id, exam.courseId);
      const titles = new Map(topics.map((topic) => [topic.id, topic.title]));
      const text = await writeScope(ctx, exam, [...new Set(answer.topicIds)], current, null, titles);
      return { value: `Öğrenci konu seçiciden seçti. ${text}`, detail: `${answer.topicIds.length} konu` };
    });
    lines.push(line);
  } catch (error) {
    lines.push(`${handle} kapsamı yazılamadı: ${error instanceof Error ? error.message : String(error)}`);
  }
  return [resultBlock('update_exam_topics', lines)];
}

/** "6. haftadayız": every named course — or every course — starts its term so that today is in that week. */
async function setTermWeek(ctx: ToolContext, courseIds: readonly string[], week: number): Promise<string[]> {
  const clamped = Math.min(MAX_WEEK, Math.max(1, Math.round(week)));
  const all = courseIds.length > 0 ? [...courseIds] : ctx.snapshot.context.courses.map((course) => course.id);
  if (all.length === 0) return ['Dönem haftası yazılamadı: ders yok.'];
  // A course already in that week is left alone: nothing to write, nothing to show.
  const ids = all.filter((id) => ctx.snapshot.state.termWeek[id] !== clamped);
  if (ids.length === 0) return [`Dönem haftası zaten ${clamped}: ${all.map((id) => courseName(ctx, id)).filter(Boolean).join(', ')}.`];
  const start = termStartFor(ctx.today, clamped);
  const names = ids.map((id) => courseName(ctx, id)).filter(Boolean).join(', ');
  return await ctx.answer.run('set_term_week', `Dönem haftası ${clamped} olarak yazılıyor`, ids.map((id) => ctx.handles.of('D', id)), async () => {
    const { error } = await ctx.user.from('courses').update({ term_start_date: start }).in('id', ids);
    if (error) throw dbError('set term start', error);
    for (const id of ids) {
      (ctx.snapshot.state.termWeek as Record<string, number | null>)[id] = teachingWeekOf(start, ctx.today);
    }
    ctx.invalidate.add('courses');
    ctx.answer.addCard({
      type: 'change_set',
      id: ctx.answer.nextCardId('term'),
      status: 'applied',
      label: `Dönem haftası: ${clamped}`,
      lines: [{ kind: 'calendar', text: `${names}: bu hafta dönemin ${clamped}. haftası (1. hafta ${start} haftası).` }],
      dailyLogId: null,
      proposal: null,
      error: null,
    });
    return { value: [`Dönem haftası ${clamped} olarak yazıldı: ${names}.`], detail: `${ids.length} ders` };
  });
}

/** termWeeks from the step: each entry its own write. */
export async function setTermWeeks(ctx: ToolContext, entries: AssistantStep['termWeeks']): Promise<string[]> {
  const lines: string[] = [];
  for (const entry of entries.slice(0, 3)) {
    const { ids, unknown } = ctx.handles.idsOf(entry.courseIds, 'D');
    if (entry.courseIds.length > 0 && ids.length === 0) {
      lines.push(`Dönem haftası yazılmadı: ${unknown} ders tanınmadı.`);
      continue;
    }
    try {
      lines.push(...(await setTermWeek(ctx, ids, entry.week)));
    } catch (error) {
      lines.push(`Dönem haftası yazılamadı: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return lines.length === 0 ? [] : [resultBlock('set_term_week', lines)];
}
