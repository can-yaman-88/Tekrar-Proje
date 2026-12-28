// get_student_telemetry: the student's real numbers, as cards for them and as
// lines for the model.
//
// The record is read once per answer, whatever views are asked for. Every
// number is computed by code from rows — capacity by the planners' own
// resolveCapacity, pace by the progress screen's buildCourseProgress — and the
// model only reads the result. A view that names no row it can find says so.
import {
  type AssistantCard,
  type AssistantStep,
  MISTAKE_TAGS,
  type MistakeTag,
  QuizArtifactSchema,
  type TelemetryExamPace,
  type TelemetryView,
} from '../../_shared/contracts/assistant.contract.ts';
import type { IsoDate, TaskType } from '../../_shared/contracts/enums.contract.ts';
import { formatWeakSpotTagLines, roundPoints } from '../../_shared/domain/attempts.ts';
import { localDateIn, LOOKBACK_WEEKS, parseCapacityOverrides, resolveCapacity } from '../../_shared/domain/capacity.ts';
import { DAY_CAPACITY_SELECT, type DayCapacityRow, dateBudgets, toDayCapacityChanges } from '../../_shared/domain/day-budgets.ts';
import { readSideLoad } from '../../_shared/mas-load.ts';
import { addDays, diffInDays } from '../../_shared/domain/dates.ts';
import { type AppModuleId, isModuleOpen, moduleClosedText } from '../../_shared/domain/modules.ts';
import { aggregatePatternAccuracy, type PatternOutcomeSample, type PatternStatSource } from '../../_shared/domain/patterns.ts';
import { stepsDoneBy } from '../../_shared/domain/study-loop.ts';
import { STUDY_STYLE, type StudyStyle } from '../../_shared/domain/study-style.ts';
import { bySyllabusOrder } from '../../_shared/domain/syllabus-order.ts';
import { HttpError } from '../../_shared/errors.ts';
import { dayName } from '../../daily-checkin/format.ts';
import { loopCell } from '../../daily-checkin/prompt.ts';
import { LEECH_LAPSES } from '../../_shared/contracts/cards.contract.ts';
import { dayRef, resultBlock } from '../prompt.ts';
import { type ToolContext, minutesLabel } from './context.ts';
import {
  capacityDays,
  capacityNote,
  courseProgress,
  estimateAccuracy,
  freeMinutesPerDay,
  minutesPerFinishedTopic,
  type RecordSession,
  type RecordTask,
  type StudyRecord,
  weakSpots,
  workload,
  uncountedNote,
} from './study-record.ts';
import { preferencesOf } from '../../_shared/preferences.ts';
import { formatStudyTime, type StudyTimeSession, summarizeStudyTime } from './study-time.ts';

export type TelemetryRequest = AssistantStep['telemetry'][number];

const DEFAULT_DAYS = 14;
const MAX_DAYS = 60;
const PAGE_SIZE = 1000;
const MAX_TASK_PAGES = 20;
const MAX_WEAK_SPOTS = 15;
const MAX_WORKLOAD_ITEMS = 40;
const MAX_MATERIALS = 30;

export const TASK_TYPE_LABEL: Record<TaskType, string> = {
  learning: 'Öğrenme',
  concept_note: 'Konsept sayfası',
  concept_review: 'Konsept sayfası',
  quiz: 'Sınav (quiz)',
  advanced_problems: 'İleri seviye',
  problem_set: 'Soru seti',
  mock_exam: 'Karışık set',
  feynman: 'Feynman',
  derivation: 'Feynman',
  spaced_review: 'Tekrar',
};

/** A task kind in the student's own words: the loop's steps are named by their study style. */
function taskTypeLabel(type: TaskType, studyStyle: StudyStyle | undefined): string {
  if (studyStyle === undefined || STUDY_STYLE[studyStyle].guide === null) return TASK_TYPE_LABEL[type];
  const [step, ...more] = type === 'problem_set' ? [] : stepsDoneBy(type);
  return step === undefined || more.length > 0 ? TASK_TYPE_LABEL[type] : STUDY_STYLE[studyStyle].steps[step].tag;
}

const VIEW_LABEL: Record<TelemetryView, string> = {
  overview: 'Genel durum',
  capacity: 'Kapasite ve çalışılan süre',
  estimates: 'Tahmin ve gerçek süre',
  exam_pace: 'Sınav hızı',
  weak_spots: 'Zayıf konular',
  workload: 'İş yükü',
  course: 'Ders',
  materials: 'Materyaller',
  checkins: 'Check-in geçmişi',
  focus: 'Çalışma süreleri',
  cards: 'Kartlar',
  attempts: 'Denemeler',
  patterns: 'Örüntü isabeti',
  feynman: 'Feynman geçmişi',
};

function dbError(operation: string, cause: unknown): HttpError {
  return new HttpError('internal', `Database error during ${operation}.`, { cause });
}

const records = new WeakMap<ToolContext, Promise<StudyRecord>>();

interface TaggedStudySession {
  courseId: string | null;
  session: StudyTimeSession;
}

/** Resolved study-time sessions (with focus origin and mapped subjects) kept beside each loaded record. */
const studyTimeRecords = new WeakMap<StudyRecord, readonly TaggedStudySession[]>();

/** The record, read once per answer. */
export function studyRecord(ctx: ToolContext): Promise<StudyRecord> {
  let record = records.get(ctx);
  if (!record) {
    record = loadStudyRecord(ctx);
    records.set(ctx, record);
    // A failed read is not cached: the next view may try again.
    record.catch(() => records.delete(ctx));
  }
  return record;
}

/** Forgets the record after a write, so the next view reads the rows as they are now. */
export function forgetStudyRecord(ctx: ToolContext): void {
  records.delete(ctx);
}

export async function loadStudyRecord(ctx: Pick<ToolContext, 'user' | 'userId' | 'today'>): Promise<StudyRecord> {
  const { user, userId, today } = ctx;
  const since = addDays(today, -Math.max(MAX_DAYS, LOOKBACK_WEEKS * 7) - 1);
  const [profile, tasks, taskClock, focusClock, topics, courses, exams, links, mistakes, dayChanges] = await Promise.all([
    user.from('profiles').select('timezone, blocked_weekdays, capacity_overrides, hidden_modules, study_style').eq('id', userId).maybeSingle(),
    loadAllTasks(ctx),
    user
      .from('task_sessions')
      .select('task_id, started_at, minutes')
      .gte('started_at', `${since}T00:00:00Z`)
      .not('minutes', 'is', null)
      .limit(5000),
    user
      .from('focus_sessions')
      .select('task_id, course_id, topic_id, origin, started_at, minutes')
      .gte('started_at', `${since}T00:00:00Z`)
      .limit(5000),
    user
      .from('topics')
      .select(
        'id, course_id, title, week_number, position, ease_factor, repetitions, next_review_on, in_study_cycle, is_general, not_covered, loop_preserved_steps, loop_style',
      )
      .limit(1000),
    user.from('courses').select('id, name, code, archived_at, rubric_md, rubric_updated_at').order('name'),
    user.from('exams').select('id, course_id, title, exam_date').gte('exam_date', addDays(today, -30)).order('exam_date'),
    user.from('exam_topics').select('exam_id, topic_id'),
    user.from('topic_mistakes').select('id, topic_id, body').is('resolved_at', null).limit(400),
    // A day's own budget (H6): the days the record looks back on and ahead to.
    user
      .from('day_capacity_changes')
      .select(DAY_CAPACITY_SELECT)
      .gte('day', since)
      .lte('day', addDays(today, 60))
      .order('created_at', { ascending: true })
      .limit(5000),
  ]);
  if (profile.error) throw dbError('load profile', profile.error);
  if (taskClock.error) throw dbError('load task sessions', taskClock.error);
  if (focusClock.error) throw dbError('load focus sessions', focusClock.error);
  if (topics.error) throw dbError('load topics', topics.error);
  if (courses.error) throw dbError('load courses', courses.error);
  if (exams.error) throw dbError('load exams', exams.error);
  if (links.error) throw dbError('load exam topics', links.error);
  if (mistakes.error) throw dbError('load mistakes', mistakes.error);

  const timeZone = profile.data?.timezone ?? 'UTC';
  const blockedWeekdays = (profile.data?.blocked_weekdays ?? []).filter((day) => day >= 1 && day <= 7);
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const topicById = new Map(topics.data.map((row) => [row.id, row]));
  const courseLabelById = new Map(courses.data.map((row) => [row.id, row.code ?? row.name]));

  const sessions: RecordSession[] = [
    ...taskClock.data.flatMap((row) => {
      if (row.minutes === null) return [];
      const task = taskById.get(row.task_id);
      const topic = task ? topicById.get(task.topicId) : undefined;
      return [{
        taskId: row.task_id,
        courseId: topic?.course_id ?? null,
        topicId: task?.topicId ?? null,
        startedAt: row.started_at,
        minutes: row.minutes,
        origin: 'task' as const,
      }];
    }),
    ...focusClock.data.map((row) => ({
      taskId: row.task_id,
      courseId: row.course_id,
      topicId: row.topic_id,
      startedAt: row.started_at,
      minutes: row.minutes,
      origin: 'focus' as const,
    })),
  ];
  const taggedSessions: TaggedStudySession[] = [
    ...taskClock.data.flatMap((row) => {
      if (row.minutes === null) return [];
      const task = taskById.get(row.task_id);
      const topic = task ? topicById.get(task.topicId) : undefined;
      const resolvedCourseId = topic?.course_id ?? null;
      return [{
        courseId: resolvedCourseId,
        session: {
          startedAt: row.started_at,
          minutes: row.minutes,
          source: 'stopwatch' as const,
          // A stopwatch row belongs to a task: if the task/course is not in the record, show '?' rather than "Konu dışı".
          course: resolvedCourseId ? (courseLabelById.get(resolvedCourseId) ?? '?') : '?',
          topic: topic?.title ?? null,
        },
      }];
    }),
    ...focusClock.data.map((row) => {
      const task = row.task_id ? taskById.get(row.task_id) : undefined;
      const resolvedTopicId = row.topic_id ?? task?.topicId ?? null;
      const topic = resolvedTopicId ? topicById.get(resolvedTopicId) : undefined;
      const resolvedCourseId = row.course_id ?? topic?.course_id ?? null;
      return {
        courseId: resolvedCourseId,
        session: {
          startedAt: row.started_at,
          minutes: row.minutes,
          source: row.origin === 'tekrar' ? ('entry' as const) : ('timer' as const),
          course: resolvedCourseId === null ? null : (courseLabelById.get(resolvedCourseId) ?? '?'),
          topic: resolvedTopicId === null ? null : (topic?.title ?? '?'),
        },
      };
    }),
  ];
  const historyStart = addDays(today, -LOOKBACK_WEEKS * 7);
  // MAS deep work finished in the history is productive time, as in the planners (read-only).
  const side = await readSideLoad(user, userId, { historyFrom: historyStart, from: today, to: today, timeZone });
  const capacity = resolveCapacity({
    today,
    sideWork: side.sideWork,
    finished: tasks.flatMap((task) =>
      task.status !== 'completed' || task.completedAt === null
        ? []
        : [
            {
              taskId: task.id,
              parentTaskId: task.parentTaskId,
              finishedOn: localDateIn(task.completedAt, timeZone),
              estimatedMinutes: task.estimatedMinutes,
            },
          ],
    ),
    // Readings filed under a task stand in for that task's estimate, as in the planners.
    timed: sessions.flatMap((session) =>
      session.taskId === null || localDateIn(session.startedAt, timeZone) < addDays(historyStart, -1)
        ? []
        : [{ taskId: session.taskId, startedOn: localDateIn(session.startedAt, timeZone), minutes: session.minutes }],
    ),
    // Focus stretches under a course or topic (no task) count as measured study on their day; "konu dışı" does not.
    looseStudy: sessions.flatMap((session) =>
      session.origin !== 'focus' || session.courseId === null || session.taskId !== null
        ? []
        : [{ startedOn: localDateIn(session.startedAt, timeZone), minutes: session.minutes }],
    ),
    blockedWeekdays,
    overrides: parseCapacityOverrides(profile.data?.capacity_overrides),
  });

  const topicsByExam = new Map<string, string[]>();
  for (const link of links.data) topicsByExam.set(link.exam_id, [...(topicsByExam.get(link.exam_id) ?? []), link.topic_id]);

  const activeCourses = courses.data.filter((row) => row.archived_at === null);
  const activeCourseIds = new Set(activeCourses.map((row) => row.id));
  const record: StudyRecord = {
    today,
    timeZone,
    capacity,
    dateBudgets: dayChanges.error ? {} : dateBudgets(toDayCapacityChanges(dayChanges.data as unknown as DayCapacityRow[])),
    tasks,
    sessions,
    uncountedTopics: uncountedByCourse(
      topics.data.filter((row) => !row.in_study_cycle && !row.is_general && !row.not_covered && activeCourseIds.has(row.course_id)),
    ),
    topics: topics.data
      .filter((row) => row.in_study_cycle && !row.is_general && activeCourseIds.has(row.course_id))
      .map((row) => ({
        id: row.id,
        courseId: row.course_id,
        title: row.title,
        weekNumber: row.week_number,
        position: row.position,
        easeFactor: Number(row.ease_factor),
        repetitions: row.repetitions,
        nextReviewOn: row.next_review_on,
        loopPreservedSteps: row.loop_preserved_steps,
        loopStyle: row.loop_style,
      })),
    courses: activeCourses.map((row) => ({
      id: row.id,
      label: row.code ?? row.name,
      rubricMd: row.rubric_md ?? null,
      rubricUpdatedAt: row.rubric_updated_at ?? null,
    })),
    exams: exams.data
      .filter((row) => activeCourseIds.has(row.course_id))
      .map((row) => ({
        id: row.id,
        courseId: row.course_id,
        title: row.title,
        examDate: row.exam_date,
        topicIds: topicsByExam.get(row.id) ?? [],
      })),
    openMistakes: mistakes.data.map((row) => ({ id: row.id, topicId: row.topic_id, body: row.body })),
    ...preferencesOf(profile.data),
  };
  studyTimeRecords.set(record, taggedSessions);
  return record;
}

/** Every task the student has, page by page: pace and accuracy reach back the whole term. */
async function loadAllTasks(ctx: Pick<ToolContext, 'user'>): Promise<RecordTask[]> {
  const rows: RecordTask[] = [];
  for (let page = 0; page < MAX_TASK_PAGES; page++) {
    const { data, error } = await ctx.user
      .from('tasks')
      .select(
        'id, topic_id, parent_task_id, type, status, title, due_date, estimated_minutes, completed_at, completed_count, correct_count, score_passed, source, is_extra',
      )
      .order('id', { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    if (error) throw dbError('load tasks', error);
    rows.push(
      ...data.map((row) => ({
        id: row.id,
        topicId: row.topic_id,
        parentTaskId: row.parent_task_id,
        type: row.type,
        status: row.status,
        title: row.title,
        dueDate: row.due_date,
        estimatedMinutes: row.estimated_minutes,
        completedAt: row.completed_at,
        completedCount: row.completed_count,
        correctCount: row.correct_count,
        scorePassed: row.score_passed,
        source: row.source,
        isExtra: row.is_extra,
      })),
    );
    if (data.length < PAGE_SIZE) break;
  }
  return rows;
}

interface ViewResult {
  card: AssistantCard | null;
  lines: string[];
  refs: string[];
  detail: string;
}

/** Runs each view the step asked for; a view that fails is said in its own result, the others go on. */
export async function runTelemetry(ctx: ToolContext, requests: readonly TelemetryRequest[]): Promise<string[]> {
  const blocks: string[] = [];
  const seen = new Set<string>();
  for (const request of requests.slice(0, 4)) {
    const key = JSON.stringify(request);
    if (seen.has(key)) continue;
    seen.add(key);
    const days = Math.min(MAX_DAYS, Math.max(1, request.days ?? DEFAULT_DAYS));
    const title = `get_student_telemetry ${request.view}`;
    try {
      const result = await ctx.answer.run(
        'get_student_telemetry',
        `${VIEW_LABEL[request.view]} okunuyor`,
        [request.courseId, request.examId, request.topicId, request.taskId].filter((ref): ref is string => !!ref),
        async () => {
          const record = await studyRecord(ctx);
          const value = await runView(ctx, record, request, days);
          return { value, detail: value.detail, refs: value.refs };
        },
      );
      if (result.card) ctx.answer.addCard(result.card);
      blocks.push(resultBlock(`${title} · ${result.detail}`, result.lines));
    } catch (error) {
      blocks.push(resultBlock(title, [`Okunamadı: ${error instanceof Error ? error.message : String(error)}`]));
    }
  }
  return blocks;
}

/** The views that show one part of the app and nothing else. */
const VIEW_MODULE: Partial<Record<TelemetryView, AppModuleId>> = { cards: 'cards', focus: 'study_time' };

async function runView(ctx: ToolContext, record: StudyRecord, request: TelemetryRequest, days: number): Promise<ViewResult> {
  const part = VIEW_MODULE[request.view];
  if (part !== undefined && !isModuleOpen(record.hiddenModules ?? [], part)) {
    return { card: null, lines: [moduleClosedText(part)], refs: [], detail: 'bölüm kapalı' };
  }
  const courseId = ctx.handles.idOf(request.courseId, 'D');
  const examId = ctx.handles.idOf(request.examId, 'S');
  const topicId = ctx.handles.idOf(request.topicId, 'K');
  const taskId = ctx.handles.idOf(request.taskId, 'T');
  switch (request.view) {
    case 'capacity':
      return capacityView(ctx, record, days);
    case 'estimates':
      return estimatesView(ctx, record, days);
    case 'exam_pace':
      return examPaceView(ctx, record, examId, courseId);
    case 'overview':
      return overviewView(ctx, record);
    case 'weak_spots':
      return await weakSpotsView(ctx, record, courseId, topicId, days);
    case 'workload':
      return workloadView(ctx, record, taskId, days);
    case 'course':
      return courseView(ctx, record, courseId, examId);
    case 'materials':
      return await materialsView(ctx, topicId, taskId);
    case 'checkins':
      return await checkinsView(ctx, days);
    case 'focus':
      return focusView(record, days, courseId);
    case 'cards':
      return await cardsView(ctx, courseId, topicId, days);
    case 'attempts':
      return await attemptsView(ctx, record, courseId, topicId, days);
    case 'patterns':
      return await patternsView(ctx, record, courseId, topicId, days);
    case 'feynman':
      return await feynmanView(ctx, record, courseId, topicId, days);
  }
}

/**
 * The flashcards: how many, how well the learned ones are recalled per topic
 * ("Tekrar" on a learned card is a lapse), and the cards forgotten most —
 * named C… so the next step can rewrite them (flashcards source cards).
 */
async function cardsView(ctx: ToolContext, courseId: string | null, topicId: string | null, days: number): Promise<ViewResult> {
  let cardsQuery = ctx.user
    .from('cards')
    .select('id, topic_id, course_id, kind, front, status, state, reps, lapses, due')
    .order('lapses', { ascending: false })
    .limit(5000);
  if (topicId) cardsQuery = cardsQuery.eq('topic_id', topicId);
  else if (courseId) cardsQuery = cardsQuery.eq('course_id', courseId);
  const from = addDays(ctx.today, -days);
  const [cards, reviews] = await Promise.all([
    cardsQuery,
    ctx.user.from('card_reviews').select('card_id, topic_id, rating, state_before').gte('reviewed_on', from).limit(20000),
  ]);
  if (cards.error) throw dbError('load cards', cards.error);
  if (reviews.error) throw dbError('load card reviews', reviews.error);
  const rows = cards.data;
  if (rows.length === 0) {
    return { card: null, lines: ['Hiç kart yok. Kartlar sayfasından ya da "kart çıkar" diyerek eklenir.'], refs: [], detail: 'kart yok' };
  }
  const ids = new Set(rows.map((row) => row.id));
  const answered = reviews.data.filter((row) => ids.has(row.card_id));
  const learned = answered.filter((row) => row.state_before >= 2);
  const pct = (part: number, whole: number) => (whole === 0 ? '-' : `%${Math.round((part / whole) * 100)}`);
  const now = Date.now();
  const active = rows.filter((row) => row.status === 'active');
  const dueNow = active.filter((row) => row.state > 0 && Date.parse(row.due) <= now).length;
  const fresh = active.filter((row) => row.state === 0).length;

  const topicTitle = new Map(ctx.snapshot.context.topics.map((topic) => [topic.id, topic.title]));
  const byTopic = new Map<string, { cards: number; leech: number; answers: number; recalled: number }>();
  for (const row of active) {
    const key = row.topic_id ?? '-';
    const entry = byTopic.get(key) ?? { cards: 0, leech: 0, answers: 0, recalled: 0 };
    entry.cards++;
    if (row.lapses >= LEECH_LAPSES) entry.leech++;
    byTopic.set(key, entry);
  }
  for (const row of learned) {
    const entry = byTopic.get(row.topic_id ?? '-');
    if (!entry) continue;
    entry.answers++;
    if (row.rating >= 2) entry.recalled++;
  }
  const topicLines = [...byTopic]
    .sort(([, a], [, b]) => b.cards - a.cards)
    .slice(0, 15)
    .map(([id, entry]) =>
      [
        id === '-' ? 'konusuz' : `${ctx.handles.of('K', id)} ${topicTitle.get(id) ?? ''}`.trim(),
        `${entry.cards} kart`,
        entry.answers > 0 ? `hatırlama ${pct(entry.recalled, entry.answers)} (${entry.answers} cevap)` : 'öğrenilmiş kart cevabı yok',
        entry.leech > 0 ? `inatçı ${entry.leech}` : null,
      ]
        .filter(Boolean)
        .join(' | '),
    );
  const weakest = active.filter((row) => row.lapses > 0).slice(0, 8);
  const lines = [
    `${rows.length} kart: ${active.length} aktif (${fresh} henüz öğrenilmemiş), ${rows.filter((row) => row.status === 'draft').length} taslak, ` +
      `${rows.filter((row) => row.status === 'suspended').length} askıda. Şu an vadesi gelen ${dueNow} kart.`,
    `Son ${days} günde ${answered.length} cevap; öğrenilmiş kartlarda hatırlama ${pct(learned.filter((row) => row.rating >= 2).length, learned.length)}.`,
    ...topicLines,
    ...(weakest.length
      ? [
          'En çok unutulanlar:',
          ...weakest.map(
            (row) =>
              `[${ctx.handles.of('C', row.id)}] ${row.front.replace(/\s+/g, ' ').slice(0, 140)} | ${row.topic_id ? ctx.handles.of('K', row.topic_id) : '-'} | ${row.lapses} kez unutuldu`,
          ),
        ]
      : []),
  ];
  return {
    card: null,
    lines,
    refs: weakest.map((row) => ctx.handles.of('C', row.id)),
    detail: `${active.length} aktif kart, ${answered.length} cevap`,
  };
}

function capacityView(ctx: ToolContext, record: StudyRecord, days: number): ViewResult {
  const from = addDays(record.today, -days);
  const to = addDays(record.today, 6);
  const rows = capacityDays(record, from, to);
  const past = rows.filter((day) => day.date < record.today);
  const capacity = past.reduce((sum, day) => sum + day.capacityMinutes, 0);
  const planned = past.reduce((sum, day) => sum + day.plannedMinutes, 0);
  const studied = past.reduce((sum, day) => sum + day.actualMinutes, 0);
  const coming = rows.filter((day) => day.date >= record.today);
  const lines = [
    `Son ${days} gün: kapasite ${minutesLabel(capacity)}, planlanan ${minutesLabel(planned)}, çalışılan ${minutesLabel(studied)}` +
      (planned > 0 ? ` (planın %${Math.round((studied / planned) * 100)}'i).` : '.'),
    `Önümüzdeki 7 gün: kapasite ${minutesLabel(coming.reduce((s, d) => s + d.capacityMinutes, 0))}, planlanan ${minutesLabel(coming.reduce((s, d) => s + d.plannedMinutes, 0))}.`,
    capacityNote(record.capacity),
    'gün | kapasite dk | planlanan dk | çalışılan dk',
    ...rows.map((day) => `${dayRef(day.date, record.today)} | ${day.capacityMinutes} | ${day.plannedMinutes} | ${day.date > record.today ? '-' : day.actualMinutes}`),
  ];
  return {
    card: {
      type: 'telemetry',
      id: ctx.answer.nextCardId('telemetry'),
      title: `Kapasite · son ${days} gün`,
      from,
      to,
      days: rows.slice(-62),
      estimates: [],
      exams: [],
      capacityNote: capacityNote(record.capacity),
      lines: lines.slice(0, 2),
    },
    lines,
    refs: [],
    detail: `${rows.length} gün`,
  };
}

function estimatesView(ctx: ToolContext, record: StudyRecord, days: number): ViewResult {
  const since = addDays(record.today, -Math.max(days, 28));
  const estimates = estimateAccuracy(record, since, (type) => taskTypeLabel(type, record.studyStyle));
  const lines =
    estimates.length === 0
      ? ['Süresi ölçülmüş (zamanlayıcıyla) bitmiş görev yok; tahminler karşılaştırılamıyor.']
      : [
          'tür | ort. tahmin dk | ort. gerçek dk | örnek',
          ...estimates.map((row) => `${row.label} | ${row.estimatedMinutes} | ${row.actualMinutes} | ${row.samples}`),
        ];
  return {
    card:
      estimates.length === 0
        ? null
        : {
            type: 'telemetry',
            id: ctx.answer.nextCardId('telemetry'),
            title: 'Tahmin ve gerçek süre',
            from: since,
            to: record.today,
            days: [],
            estimates: estimates.slice(0, 20),
            exams: [],
            capacityNote: null,
            lines: [],
          },
    lines,
    refs: [],
    detail: `${estimates.reduce((sum, row) => sum + row.samples, 0)} ölçülmüş görev`,
  };
}

function examPace(ctx: ToolContext, record: StudyRecord, examId: string): TelemetryExamPace | null {
  const exam = record.exams.find((row) => row.id === examId);
  if (!exam || exam.examDate < record.today) return null;
  const progress = courseProgress({
    ...record,
    // The pace is this exam's: its scope, whatever the course's next exam is.
    exams: [exam],
  }).find((row) => row.courseId === exam.courseId);
  if (!progress?.exam) return null;
  return {
    examId: exam.id,
    handle: ctx.handles.of('S', exam.id),
    title: exam.title,
    date: exam.examDate,
    daysLeft: progress.exam.daysLeft,
    topicsTotal: progress.exam.topicsInScope,
    topicsLeft: progress.exam.topicsInScope - progress.exam.topicsReady,
    pacePerWeek: Math.round((progress.observedPace ?? 0) * 10) / 10,
    neededPerWeek: Math.round((progress.requiredPace ?? 0) * 10) / 10,
    minutesPerTopic: minutesPerFinishedTopic(record, exam.courseId),
    freeMinutesPerDay: freeMinutesPerDay(record, exam.examDate),
  };
}

function examPaceView(ctx: ToolContext, record: StudyRecord, examId: string | null, courseId: string | null): ViewResult {
  const exams = record.exams
    .filter((exam) => exam.examDate >= record.today)
    .filter((exam) => (examId === null ? courseId === null || exam.courseId === courseId : exam.id === examId))
    .slice(0, 6);
  const paces = exams.flatMap((exam) => {
    const pace = examPace(ctx, record, exam.id);
    return pace ? [pace] : [];
  });
  const lines =
    paces.length === 0
      ? ['Önümüzde (istenen) bir sınav yok.']
      : paces.map((pace) => {
          const exam = record.exams.find((row) => row.id === pace.examId);
          const scope = exam && exam.topicIds.length === 0 ? ' Kapsam girilmemiş: dersin bütün konuları sayıldı.' : '';
          return (
            `[${pace.handle}] ${pace.title}: ${pace.daysLeft} gün kaldı; ${pace.topicsLeft}/${pace.topicsTotal} konu hazır değil; ` +
            `hızın haftada ${pace.pacePerWeek}, gereken ${pace.neededPerWeek}; bir konu sana ortalama ` +
            `${pace.minutesPerTopic === null ? 'bilinmiyor (bitmiş konu yok)' : minutesLabel(pace.minutesPerTopic)}; ` +
            `sınava kadar günde ortalama ${minutesLabel(pace.freeMinutesPerDay)} boş.${scope}`
          );
        });
  return {
    card:
      paces.length === 0
        ? null
        : {
            type: 'telemetry',
            id: ctx.answer.nextCardId('telemetry'),
            title: paces.length === 1 ? `${paces[0]!.title} · hız` : 'Sınavlara hız',
            from: record.today,
            to: paces.reduce((last, pace) => (pace.date > last ? pace.date : last), record.today),
            days: [],
            estimates: [],
            exams: paces,
            capacityNote: null,
            lines: [],
          },
    lines,
    refs: paces.map((pace) => pace.handle),
    detail: `${paces.length} sınav`,
  };
}

/** Topics the record leaves out, per course: the "N konu sayılmadı" note. */
function uncountedByCourse(rows: readonly { course_id: string; week_number: number | null }[]) {
  const out: Record<string, { count: number; weekless: number }> = {};
  for (const row of rows) {
    const entry = (out[row.course_id] ??= { count: 0, weekless: 0 });
    entry.count++;
    if (row.week_number === null) entry.weekless++;
  }
  return out;
}

function overviewView(ctx: ToolContext, record: StudyRecord): ViewResult {
  const progress = courseProgress(record);
  const week = capacityDays(record, record.today, addDays(record.today, 6));
  const late = workload(record, addDays(record.today, -1)).items;
  const isOpen = (module: AppModuleId) => isModuleOpen(record.hiddenModules ?? [], module);
  const dueReviews = record.topics.filter((topic) => topic.nextReviewOn !== null && topic.nextReviewOn <= record.today);
  const paces = record.exams
    .filter((exam) => exam.examDate >= record.today && diffInDays(record.today, exam.examDate) <= 30)
    .flatMap((exam) => {
      const pace = examPace(ctx, record, exam.id);
      return pace ? [pace] : [];
    });
  const lines = [
    ...progress.map((course) => {
      const handle = ctx.handles.of('D', course.courseId);
      return (
        `[${handle}] ${course.courseLabel}: ${course.finishedTopics}/${course.totalTopics} konu bitti` +
        `${course.startedTopics > 0 ? `, ${course.startedTopics} yarım` : ''}` +
        `${course.accuracyPercent === null ? '' : `, isabet %${course.accuracyPercent}`}. ${course.message}` +
        (uncountedNote(record, course.courseId) === null ? '' : ` ${uncountedNote(record, course.courseId)}`)
      );
    }),
    `Bu hafta: ${minutesLabel(week.reduce((s, d) => s + d.plannedMinutes, 0))} iş planlı, kapasite ${minutesLabel(week.reduce((s, d) => s + d.capacityMinutes, 0))}.`,
    `Geciken açık iş: ${late.length} (${minutesLabel(late.reduce((s, i) => s + i.minutes, 0))}).` +
      (isOpen('spaced_review') ? ` Tekrarı gelmiş konu: ${dueReviews.length}.` : '') +
      (isOpen('notebook') ? ` Açık hata kaydı: ${record.openMistakes.length}.` : ''),
  ];
  return {
    card: {
      type: 'telemetry',
      id: ctx.answer.nextCardId('telemetry'),
      title: 'Genel durum',
      from: record.today,
      to: addDays(record.today, 6),
      days: week,
      estimates: [],
      exams: paces,
      capacityNote: null,
      lines: lines.slice(0, 12),
    },
    lines,
    refs: progress.map((course) => ctx.handles.of('D', course.courseId)),
    detail: `${progress.length} ders`,
  };
}

const REASON_LABEL = {
  open_mistakes: 'açık hata kaydı',
  low_accuracy: 'son sınavda %60 altı',
  ease_drop: 'kolaylık katsayısı düşük',
  review_overdue: 'tekrarı gecikmiş',
  fading: 'tekrarı yaklaşıyor',
} as const;

function attemptMatchesCourse(
  attempt: { exam_id: string | null; summary: unknown },
  courseId: string,
  courseExamIds: ReadonlySet<string>,
): boolean {
  if (attempt.exam_id && courseExamIds.has(attempt.exam_id)) return true;
  if (attempt.summary && typeof attempt.summary === 'object' && !Array.isArray(attempt.summary)) {
    const cid = (attempt.summary as { courseId?: unknown }).courseId;
    if (cid === courseId) return true;
  }
  return false;
}

async function loadAttemptTagCounts(
  ctx: ToolContext,
  record: StudyRecord,
  courseId: string | null,
  topicId: string | null,
  days: number,
): Promise<Record<MistakeTag, number>> {
  const counts: Record<MistakeTag, number> = { C: 0, M: 0, S: 0, T: 0, A: 0 };
  const since = addDays(ctx.today, -days);
  const { data: attempts, error: attErr } = await ctx.user
    .from('study_attempts')
    .select('id, exam_id, summary')
    .gte('attempted_on', since)
    .order('attempted_on', { ascending: false })
    .limit(100);
  if (attErr || !attempts || attempts.length === 0) return counts;

  const courseTopicIds = courseId
    ? new Set(record.topics.filter((t) => t.courseId === courseId).map((t) => t.id))
    : null;
  const courseExamIds = courseId
    ? new Set(record.exams.filter((e) => e.courseId === courseId).map((e) => e.id))
    : null;
  const courseAttemptIds = courseId && courseExamIds
    ? new Set(attempts.filter((a) => attemptMatchesCourse(a, courseId, courseExamIds)).map((a) => a.id))
    : null;

  let itemQuery = ctx.user
    .from('study_attempt_items')
    .select('attempt_id, tags, status, topic_id')
    .in('attempt_id', attempts.map((a) => a.id))
    .not('status', 'in', '("blank","out_of_scope")')
    .limit(2000);
  if (topicId) itemQuery = itemQuery.eq('topic_id', topicId);
  const { data: items, error: itemErr } = await itemQuery;
  if (itemErr || !items) return counts;

  const validTags = new Set<string>(MISTAKE_TAGS);
  for (const row of items) {
    if (courseId && courseTopicIds && courseAttemptIds) {
      const inCourse =
        (row.topic_id !== null && courseTopicIds.has(row.topic_id)) ||
        courseAttemptIds.has(row.attempt_id);
      if (!inCourse) continue;
    }
    for (const tag of row.tags ?? []) {
      if (validTags.has(tag)) counts[tag as MistakeTag] += 1;
    }
  }
  return counts;
}

async function weakSpotsView(
  ctx: ToolContext,
  record: StudyRecord,
  courseId: string | null,
  topicId: string | null,
  days: number,
): Promise<ViewResult> {
  const spots = weakSpots(record, { courseId, topicId }).slice(0, MAX_WEAK_SPOTS);
  const tagCounts = await loadAttemptTagCounts(ctx, record, courseId, topicId, days);
  const tagLines = formatWeakSpotTagLines(tagCounts, days);
  const courseLabel = new Map(record.courses.map((course) => [course.id, course.label]));
  const topicLines =
    spots.length === 0
      ? ['Zayıf görünen konu yok: açık hata kaydı, düşük isabet, düşen kolaylık ya da gecikmiş tekrar bulunmadı.']
      : spots.flatMap((spot) => {
          const handle = ctx.handles.of('K', spot.topic.id);
          return [
            `[${handle}] ${courseLabel.get(spot.topic.courseId) ?? ''} › ${spot.topic.title}: ` +
              spot.reasons.map((reason) => REASON_LABEL[reason]).join(', ') +
              (spot.accuracy === null ? '' : `; son isabet %${Math.round(spot.accuracy * 100)}`) +
              `; kolaylık ${spot.topic.easeFactor.toFixed(2)}` +
              (spot.overdueDays === null ? '' : `; tekrar ${spot.overdueDays} gün gecikmiş`),
            ...spot.mistakes.slice(0, 5).map((mistake) => `   [${ctx.handles.of('H', mistake.id)}] ${mistake.body}`),
          ];
        });
  const lines = [
    ...topicLines,
    ...(tagLines.length > 0 ? ['', `Hata etiketleri (son ${days} gün):`, ...tagLines] : []),
  ];
  return {
    card:
      spots.length === 0
        ? null
        : {
            type: 'weak_spots',
            id: ctx.answer.nextCardId('weak'),
            topics: spots.map((spot) => ({
              topicId: spot.topic.id,
              handle: ctx.handles.of('K', spot.topic.id),
              title: spot.topic.title,
              courseName: courseLabel.get(spot.topic.courseId) ?? '',
              reasons: spot.reasons,
              accuracy: spot.accuracy,
              easeFactor: spot.topic.easeFactor,
              overdueDays: spot.overdueDays,
              mistakes: spot.mistakes
                .slice(0, 20)
                .map((mistake) => ({ id: mistake.id, handle: ctx.handles.of('H', mistake.id), body: mistake.body })),
            })),
          },
    lines,
    refs: spots.map((spot) => ctx.handles.of('K', spot.topic.id)),
    detail: `${spots.length} konu${tagLines.length > 0 ? `, ${tagLines.length} etiket` : ''}`,
  };
}

async function attemptsView(
  ctx: ToolContext,
  record: StudyRecord,
  courseId: string | null,
  topicId: string | null,
  days: number,
): Promise<ViewResult> {
  const from = addDays(ctx.today, -days);
  const { data: attempts, error: attErr } = await ctx.user
    .from('study_attempts')
    .select('id, title, attempted_on, exam_id, points_got, points_max, points_in_scope_max, summary')
    .gte('attempted_on', from)
    .order('attempted_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(40);
  if (attErr) throw dbError('load attempts', attErr);

  if (!attempts || attempts.length === 0) {
    return { card: null, lines: [`Son ${days} günde kayıtlı deneme yok.`], refs: [], detail: 'deneme yok' };
  }

  let itemQuery = ctx.user
    .from('study_attempt_items')
    .select('attempt_id, topic_id, pattern_code, points, max_points, status, tags')
    .in('attempt_id', attempts.map((a) => a.id))
    .limit(2000);
  if (topicId) itemQuery = itemQuery.eq('topic_id', topicId);
  const { data: items, error: itemErr } = await itemQuery;
  if (itemErr) throw dbError('load attempt items', itemErr);

  const courseTopicIds = courseId
    ? new Set(record.topics.filter((t) => t.courseId === courseId).map((t) => t.id))
    : null;
  const courseExamIds = courseId
    ? new Set(record.exams.filter((e) => e.courseId === courseId).map((e) => e.id))
    : null;

  const rawItems = items ?? [];
  const attemptIdsWithTopic = topicId ? new Set(rawItems.map((i) => i.attempt_id)) : null;
  const attemptIdsWithCourseItem =
    courseId && courseTopicIds
      ? new Set(rawItems.filter((i) => i.topic_id !== null && courseTopicIds.has(i.topic_id)).map((i) => i.attempt_id))
      : null;

  const visibleAttempts = attempts
    .filter((a) => {
      if (attemptIdsWithTopic && !attemptIdsWithTopic.has(a.id)) return false;
      if (courseId && courseExamIds) {
        if (!attemptMatchesCourse(a, courseId, courseExamIds) && !attemptIdsWithCourseItem?.has(a.id)) {
          return false;
        }
      }
      return true;
    })
    .slice(0, 20);

  if (visibleAttempts.length === 0) {
    return { card: null, lines: [`Son ${days} günde bu filtreye uyan kayıtlı deneme yok.`], refs: [], detail: 'deneme yok' };
  }

  const visibleIdSet = new Set(visibleAttempts.map((a) => a.id));
  const itemRows = rawItems.filter((i) => visibleIdSet.has(i.attempt_id));

  const validTags = new Set<string>(MISTAKE_TAGS);
  const tagCounts: Record<MistakeTag, number> = { C: 0, M: 0, S: 0, T: 0, A: 0 };
  const byTopic = new Map<string, { got: number; inScopeMax: number; count: number }>();
  const byPattern = new Map<string, { got: number; inScopeMax: number; count: number }>();
  const tagsByAttempt = new Map<string, Record<MistakeTag, number>>();
  const countsByAttempt = new Map<string, { blank: number; outOfScope: number }>();

  for (const item of itemRows) {
    const isOut = item.status === 'out_of_scope';
    const isBlank = item.status === 'blank';
    const earned = isOut || isBlank ? 0 : Number(item.points);
    const scopeMax = isOut ? 0 : Number(item.max_points);

    const c = countsByAttempt.get(item.attempt_id) ?? { blank: 0, outOfScope: 0 };
    if (isBlank) c.blank += 1;
    if (isOut) c.outOfScope += 1;
    countsByAttempt.set(item.attempt_id, c);

    if (!isOut && !isBlank) {
      const attTags = tagsByAttempt.get(item.attempt_id) ?? { C: 0, M: 0, S: 0, T: 0, A: 0 };
      for (const t of item.tags ?? []) {
        if (validTags.has(t)) {
          tagCounts[t as MistakeTag] += 1;
          attTags[t as MistakeTag] += 1;
        }
      }
      tagsByAttempt.set(item.attempt_id, attTags);
    }

    if (item.topic_id) {
      const cur = byTopic.get(item.topic_id) ?? { got: 0, inScopeMax: 0, count: 0 };
      cur.got = roundPoints(cur.got + earned);
      cur.inScopeMax = roundPoints(cur.inScopeMax + scopeMax);
      cur.count += 1;
      byTopic.set(item.topic_id, cur);
    }
    if (item.pattern_code) {
      const cur = byPattern.get(item.pattern_code) ?? { got: 0, inScopeMax: 0, count: 0 };
      cur.got = roundPoints(cur.got + earned);
      cur.inScopeMax = roundPoints(cur.inScopeMax + scopeMax);
      cur.count += 1;
      byPattern.set(item.pattern_code, cur);
    }
  }

  const topicTitle = new Map(record.topics.map((t) => [t.id, t.title]));
  const attemptLines = visibleAttempts.map((a) => {
    const code = `A${a.id.replace(/-/g, '').slice(0, 8).toLowerCase()}`;
    const got = Number(a.points_got);
    const inScope = Number(a.points_in_scope_max);
    const pct = inScope > 0 ? `%${Math.round((got / inScope) * 100)}` : '-';
    const attTags = tagsByAttempt.get(a.id);
    const tagStr = attTags
      ? MISTAKE_TAGS.filter((t) => attTags[t] > 0).map((t) => `${t}×${attTags[t]}`).join(', ')
      : '';
    const summaryObj = a.summary && typeof a.summary === 'object' && !Array.isArray(a.summary)
      ? (a.summary as { blankCount?: unknown; outOfScopeCount?: unknown })
      : null;
    const itemCounts = countsByAttempt.get(a.id);
    const blankCount = itemCounts?.blank ?? (typeof summaryObj?.blankCount === 'number' ? summaryObj.blankCount : 0);
    const outOfScopeCount =
      itemCounts?.outOfScope ?? (typeof summaryObj?.outOfScopeCount === 'number' ? summaryObj.outOfScopeCount : 0);
    const extras = [
      outOfScopeCount > 0 ? `${outOfScopeCount} kapsam dışı` : null,
      blankCount > 0 ? `${blankCount} boş` : null,
      tagStr ? `etiket: ${tagStr}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return `- [${code}] ${a.title} | ${dayRef(a.attempted_on as IsoDate, ctx.today)} | ${got}/${inScope} (${pct})${extras ? ` | ${extras}` : ''}`;
  });

  const tagLines = formatWeakSpotTagLines(tagCounts, days);
  const topicLines = [...byTopic.entries()]
    .sort(([, a], [, b]) => b.count - a.count)
    .slice(0, 12)
    .map(([tid, stats]) => {
      const pct = stats.inScopeMax > 0 ? `%${Math.round((stats.got / stats.inScopeMax) * 100)}` : '-';
      return `- [${ctx.handles.of('K', tid)}] ${topicTitle.get(tid) ?? ''}: ${stats.got}/${stats.inScopeMax} (${pct}, ${stats.count} soru)`;
    });
  const patternLines = [...byPattern.entries()]
    .sort(([, a], [, b]) => b.count - a.count)
    .slice(0, 12)
    .map(([pat, stats]) => {
      const pct = stats.inScopeMax > 0 ? `%${Math.round((stats.got / stats.inScopeMax) * 100)}` : '-';
      return `- ${pat}: ${stats.got}/${stats.inScopeMax} (${pct}, ${stats.count} soru)`;
    });

  const lines = [
    `Son ${days} günde ${visibleAttempts.length} deneme:`,
    ...attemptLines,
    ...(tagLines.length > 0 ? ['', 'Etiket dağılımı:', ...tagLines] : []),
    ...(topicLines.length > 0 ? ['', 'Konuya göre:', ...topicLines] : []),
    ...(patternLines.length > 0 ? ['', 'Örüntüye göre:', ...patternLines] : []),
  ];

  return {
    card: null,
    lines,
    refs: visibleAttempts.map((a) => `A${a.id.replace(/-/g, '').slice(0, 8).toLowerCase()}`),
    detail: `${visibleAttempts.length} deneme`,
  };
}

function workloadView(ctx: ToolContext, record: StudyRecord, taskId: string | null, days: number): ViewResult {
  const task = taskId === null ? null : record.tasks.find((row) => row.id === taskId);
  const until = task && task.dueDate >= record.today ? task.dueDate : addDays(record.today, Math.min(days, 21));
  const result = workload(record, until);
  const late = result.items.filter((item) => item.daysLate > 0);
  const title = task ? `${task.title} için iş yükü` : `${dayName(until)} gününe kadar iş yükü`;
  const lines = [
    `${dayRef(until, record.today)} gününe kadar ${minutesLabel(result.workMinutes)} iş var (${result.items.length} görev, ${late.length} tanesi gecikmiş); ` +
      `o güne kadar kapasiten ${minutesLabel(result.freeMinutes)}. ` +
      (result.gapMinutes > 0 ? `${minutesLabel(result.gapMinutes)} açık var.` : `${minutesLabel(-result.gapMinutes)} pay kalıyor.`),
    ...result.items.slice(0, MAX_WORKLOAD_ITEMS).map((item) => {
      const handle = ctx.handles.of('T', item.task.id);
      return `[${handle}] ${item.task.title} | ${dayRef(item.task.dueDate, record.today)} | ~${item.minutes} dk${item.daysLate > 0 ? ` | ${item.daysLate} gün gecikmiş` : ''}`;
    }),
  ];
  return {
    card: {
      type: 'workload_gap',
      id: ctx.answer.nextCardId('workload'),
      title,
      until,
      workMinutes: result.workMinutes,
      freeMinutes: result.freeMinutes,
      gapMinutes: result.gapMinutes,
      items: result.items.slice(0, MAX_WORKLOAD_ITEMS).map((item) => ({
        taskId: item.task.id,
        handle: ctx.handles.of('T', item.task.id),
        title: item.task.title,
        dueDate: item.task.dueDate,
        minutes: item.minutes,
        daysLate: item.daysLate,
      })),
    },
    lines,
    refs: result.items.slice(0, 10).map((item) => ctx.handles.of('T', item.task.id)),
    detail: `${result.items.length} görev, açık ${result.gapMinutes} dk`,
  };
}

function courseView(ctx: ToolContext, record: StudyRecord, courseId: string | null, examId: string | null): ViewResult {
  const exam = examId === null ? null : record.exams.find((row) => row.id === examId);
  const id = courseId ?? exam?.courseId ?? null;
  const course = record.courses.find((row) => row.id === id);
  if (!course) return { card: null, lines: ['Hangi ders olduğu bulunamadı: COURSES listesindeki bir D… gerekli.'], refs: [], detail: 'ders yok' };
  const progress = courseProgress(record).find((row) => row.courseId === course.id);
  const state = ctx.snapshot.state;
  const reviewsOpen = isModuleOpen(ctx.snapshot.context.hiddenModules, 'spaced_review');
  const topics = record.topics.filter((topic) => topic.courseId === course.id).sort(bySyllabusOrder);
  const exams = record.exams.filter((row) => row.courseId === course.id);
  const lines = [
    `[${ctx.handles.of('D', course.id)}] ${course.label}: ${progress?.message ?? ''}`,
    ...(uncountedNote(record, course.id) === null ? [] : [uncountedNote(record, course.id)!]),
    ...exams.map(
      (row) =>
        `[${ctx.handles.of('S', row.id)}] ${row.title} | ${dayRef(row.examDate, record.today)} | ` +
        (row.topicIds.length === 0 ? 'konu bağlanmamış' : row.topicIds.map((topic) => ctx.handles.of('K', topic)).join(', ')),
    ),
    'konu | hafta | döngü',
    ...topics.map((topic) => {
      const loop = state.loops[topic.id];
      return `[${ctx.handles.of('K', topic.id)}] ${topic.title} | ${topic.weekNumber ?? '-'} | ${loop ? loopCell(loop, topic.nextReviewOn, record.today, record.studyStyle, reviewsOpen) : '-'}`;
    }),
    ...(course.rubricMd && course.rubricMd.trim()
      ? [
          '',
          `Hoca kriterleri (rubric${course.rubricUpdatedAt ? `, ${course.rubricUpdatedAt.slice(0, 10)}` : ''}):`,
          course.rubricMd.trim(),
        ]
      : []),
  ];
  return { card: null, lines, refs: [ctx.handles.of('D', course.id)], detail: `${topics.length} konu` };
}

async function patternsView(
  ctx: ToolContext,
  record: StudyRecord,
  courseId: string | null,
  topicId: string | null,
  days: number,
): Promise<ViewResult> {
  const topicTitleMap = new Map<string, string>();
  for (const t of record.topics) topicTitleMap.set(t.id, t.title);
  for (const t of ctx.snapshot.context.topics) topicTitleMap.set(t.id, t.title);

  let filterTopicIds: string[] | null = null;
  if (topicId) {
    filterTopicIds = [topicId];
  } else if (courseId) {
    const { data: courseTopics, error: topicErr } = await ctx.user
      .from('topics')
      .select('id, title')
      .eq('course_id', courseId);
    if (topicErr) throw dbError('load course topics for patterns', topicErr);
    filterTopicIds = (courseTopics ?? []).map((t) => {
      topicTitleMap.set(t.id, t.title);
      return t.id;
    });
    if (filterTopicIds.length === 0) {
      return { card: null, lines: ['Bu derste kayıtlı örüntü yok.'], refs: [], detail: 'örüntü yok' };
    }
  }

  let patQuery = ctx.user
    .from('topic_patterns')
    .select('id, topic_id, title, position')
    .is('archived_at', null)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(200);
  if (filterTopicIds) patQuery = patQuery.in('topic_id', filterTopicIds);

  const { data: patRows, error: patErr } = await patQuery;
  if (patErr) throw dbError('load patterns for telemetry', patErr);
  if (!patRows || patRows.length === 0) {
    return { card: null, lines: ['Bu kapsamda kayıtlı örüntü yok.'], refs: [], detail: 'örüntü yok' };
  }

  const missingTopicIds = [...new Set(patRows.map((p) => p.topic_id).filter((id) => !topicTitleMap.has(id)))];
  if (missingTopicIds.length > 0) {
    const { data: extraTopics } = await ctx.user.from('topics').select('id, title').in('id', missingTopicIds);
    for (const t of extraTopics ?? []) topicTitleMap.set(t.id, t.title);
  }

  const sources: PatternStatSource[] = patRows.map((p) => ({
    patternId: p.id,
    patternHandle: `O${p.id.replace(/-/g, '').slice(0, 8).toLowerCase()}`,
    title: p.title,
    topicId: p.topic_id,
    topicTitle: topicTitleMap.get(p.topic_id) ?? '',
  }));

  const from = addDays(ctx.today, -days);
  const [attemptsRes, quizMsgsRes] = await Promise.all([
    ctx.user.from('study_attempts').select('id').gte('attempted_on', from).limit(100),
    ctx.user
      .from('assistant_messages')
      .select('canvas_artifact')
      .eq('role', 'assistant')
      .not('canvas_artifact', 'is', null)
      .gte('created_at', `${from}T00:00:00Z`)
      .order('created_at', { ascending: false })
      .limit(200),
  ]);
  if (attemptsRes.error) throw dbError('load attempts for patterns telemetry', attemptsRes.error);
  if (quizMsgsRes.error) throw dbError('load quizzes for patterns telemetry', quizMsgsRes.error);

  const samples: PatternOutcomeSample[] = [];
  const attemptIds = (attemptsRes.data ?? []).map((a) => a.id);
  if (attemptIds.length > 0) {
    const { data: items, error: itemsErr } = await ctx.user
      .from('study_attempt_items')
      .select('pattern_id, pattern_code, status, points, max_points')
      .in('attempt_id', attemptIds)
      .not('status', 'in', '("blank","out_of_scope")')
      .limit(2000);
    if (itemsErr) throw dbError('load attempt items for patterns telemetry', itemsErr);
    for (const item of items ?? []) {
      if (!item.pattern_id && !item.pattern_code) continue;
      samples.push({
        patternId: item.pattern_id,
        patternHandle: item.pattern_code,
        correct: item.status === 'correct',
        points: Number(item.points),
        maxPoints: Number(item.max_points),
      });
    }
  }

  for (const row of quizMsgsRes.data ?? []) {
    const parsed = QuizArtifactSchema.safeParse(row.canvas_artifact);
    if (!parsed.success || !parsed.data.result) continue;
    const answerByQ = new Map(parsed.data.result.answers.map((a) => [a.questionId, a]));
    for (const q of parsed.data.questions) {
      if (!q.pattern && !q.patternId) continue;
      const ans = answerByQ.get(q.id);
      if (!ans) continue;
      samples.push({
        patternId: q.patternId ?? null,
        patternHandle: q.pattern ?? null,
        correct: ans.correct,
      });
    }
  }

  const aggregated = aggregatePatternAccuracy(sources, samples);
  const testedCount = aggregated.filter((r) => r.total > 0).length;
  const lines = [
    `Son ${days} günde örüntü isabeti (${aggregated.length} örüntü, ${testedCount} tanesinde soru çözümü var):`,
    ...aggregated.map((row) => {
      const score = row.total > 0 ? `${row.correct}/${row.total} (%${row.percent})` : '0/0 (henüz ölçülmedi)';
      const pts = row.pointsMax !== null ? ` · ${row.pointsGot}/${row.pointsMax} puan` : '';
      return `- [${row.pattern}] ${row.title} ([${ctx.handles.of('K', row.topicId)}] ${row.topicTitle}): ${score}${pts}`;
    }),
  ];
  return {
    card: null,
    lines,
    refs: aggregated.map((r) => r.pattern),
    detail: `${aggregated.length} örüntü`,
  };
}

async function feynmanView(
  ctx: ToolContext,
  record: StudyRecord,
  courseId: string | null,
  topicId: string | null,
  days: number,
): Promise<ViewResult> {
  const topicTitleMap = new Map<string, string>();
  for (const t of record.topics) topicTitleMap.set(t.id, t.title);
  for (const t of ctx.snapshot.context.topics) topicTitleMap.set(t.id, t.title);

  let filterTopicIds: string[] | null = null;
  if (topicId) {
    filterTopicIds = [topicId];
  } else if (courseId) {
    const { data: courseTopics, error: topicErr } = await ctx.user
      .from('topics')
      .select('id, title')
      .eq('course_id', courseId);
    if (topicErr) throw dbError('load course topics for feynman telemetry', topicErr);
    filterTopicIds = (courseTopics ?? []).map((t) => {
      topicTitleMap.set(t.id, t.title);
      return t.id;
    });
    if (filterTopicIds.length === 0) {
      return { card: null, lines: ['Bu derste kayıtlı Feynman incelemesi yok.'], refs: [], detail: 'inceleme yok' };
    }
  }

  const from = addDays(ctx.today, -days);
  let query = ctx.user
    .from('feynman_reviews')
    .select('id, topic_id, coverage, closed_since_last, still_missing, created_at')
    .gte('created_at', `${from}T00:00:00Z`)
    .order('created_at', { ascending: true })
    .limit(200);
  if (filterTopicIds) query = query.in('topic_id', filterTopicIds);

  const { data: rows, error } = await query;
  if (error) throw dbError('load feynman reviews', error);
  if (!rows || rows.length === 0) {
    return { card: null, lines: [`Son ${days} günde kayıtlı Feynman incelemesi yok.`], refs: [], detail: 'inceleme yok' };
  }

  const missingTopicIds = [...new Set(rows.map((r) => r.topic_id).filter((id) => !topicTitleMap.has(id)))];
  if (missingTopicIds.length > 0) {
    const { data: extraTopics } = await ctx.user.from('topics').select('id, title').in('id', missingTopicIds);
    for (const t of extraTopics ?? []) topicTitleMap.set(t.id, t.title);
  }

  const byTopic = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byTopic.get(row.topic_id) ?? [];
    list.push(row);
    byTopic.set(row.topic_id, list);
  }

  const lines: string[] = [`Son ${days} günde Feynman kapsam geçmişi (${rows.length} inceleme, ${byTopic.size} konu):`];
  for (const [tid, list] of byTopic) {
    const title = topicTitleMap.get(tid) ?? 'Konu';
    const progression = list
      .map((r) => `%${r.coverage} (${dayName(r.created_at.slice(0, 10) as IsoDate)})`)
      .join(' → ');
    const latest = list[list.length - 1]!;
    const diffBits: string[] = [];
    if (latest.closed_since_last.length > 0) diffBits.push(`kapanan ${latest.closed_since_last.length}`);
    if (latest.still_missing.length > 0) diffBits.push(`hâlâ eksik ${latest.still_missing.length}`);
    const suffix = diffBits.length > 0 ? ` · ${diffBits.join(', ')}` : '';
    lines.push(`- [${ctx.handles.of('K', tid)}] ${title}: ${progression}${suffix}`);
  }

  return {
    card: null,
    lines,
    refs: [...byTopic.keys()].map((id) => ctx.handles.of('K', id)),
    detail: `${rows.length} inceleme, ${byTopic.size} konu`,
  };
}

async function materialsView(ctx: ToolContext, topicId: string | null, taskId: string | null): Promise<ViewResult> {
  if (topicId === null && taskId === null) {
    return { card: null, lines: ['Bir konu (K…) ya da görev (T…) gerekli.'], refs: [], detail: 'hedef yok' };
  }
  const { data, error } =
    taskId !== null
      ? await ctx.user.rpc('task_materials', { p_task_id: taskId })
      : await ctx.user.rpc('topic_materials', { p_topic_id: topicId! });
  if (error) throw dbError('load materials', error);
  const rows = (data ?? []).slice(0, MAX_MATERIALS);
  const lines =
    rows.length === 0
      ? ['Ek yok.']
      : rows.map(
          (row) =>
            `[${ctx.handles.of('E', row.id)}] ${row.title} | ${row.kind === 'link' ? row.url : row.mime_type} | ${row.relation}` +
            (row.task_title ? ` | ${row.task_title}` : ''),
        );
  return {
    card: null,
    lines,
    refs: rows.map((row) => ctx.handles.of('E', row.id)),
    detail: `${rows.length} ek`,
  };
}

async function checkinsView(ctx: ToolContext, days: number): Promise<ViewResult> {
  const from = addDays(ctx.today, -days);
  const { data, error } = await ctx.user
    .from('daily_logs')
    .select('log_date, status, summary, reverted_at, raw_text')
    .gte('log_date', from)
    .order('log_date', { ascending: true })
    .limit(200);
  if (error) throw dbError('load check-ins', error);
  const withLog = new Set(data.filter((row) => row.status === 'succeeded').map((row) => row.log_date));
  const missing: IsoDate[] = [];
  for (let date = from; date < ctx.today; date = addDays(date, 1)) if (!withLog.has(date)) missing.push(date);
  const lines = [
    `Son ${days} günde ${withLog.size} günün değerlendirmesi var; ${missing.length} gün yok.`,
    ...(missing.length > 0 ? [`Değerlendirmesiz günler: ${missing.map((date) => dayName(date)).join(', ')}`] : []),
    ...data.map(
      (row) =>
        `${dayRef(row.log_date, ctx.today)} | ${row.status}${row.reverted_at ? ' (geri alındı)' : ''} | ` +
        (row.raw_text.startsWith('/') ? 'komut' : 'rapor') +
        ` | ${row.summary ?? ''}`,
    ),
  ];
  return { card: null, lines, refs: [], detail: `${data.length} kayıt` };
}

function fallbackStudySessions(record: StudyRecord): TaggedStudySession[] {
  const taskById = new Map(record.tasks.map((task) => [task.id, task]));
  const topicById = new Map(record.topics.map((topic) => [topic.id, topic]));
  const courseLabel = new Map(record.courses.map((course) => [course.id, course.label]));
  return record.sessions.map((session) => {
    const task = session.taskId ? taskById.get(session.taskId) : undefined;
    const topicId = session.topicId ?? task?.topicId ?? null;
    const topic = topicId ? topicById.get(topicId) : undefined;
    const courseId = session.courseId ?? topic?.courseId ?? null;
    const isTask = session.origin === 'task';
    return {
      courseId,
      session: {
        startedAt: session.startedAt,
        minutes: session.minutes,
        source: isTask ? 'stopwatch' : 'timer',
        course: isTask
          ? (courseId ? (courseLabel.get(courseId) ?? '?') : '?')
          : (courseId === null ? null : (courseLabel.get(courseId) ?? '?')),
        topic: topicId === null ? null : (topic?.title ?? '?'),
      },
    };
  });
}

function focusView(record: StudyRecord, days: number, courseId: string | null): ViewResult {
  const tagged = studyTimeRecords.get(record) ?? fallbackStudySessions(record);
  const filtered = courseId === null ? tagged : tagged.filter((row) => row.courseId === courseId);
  const courseFilterLabel = courseId === null ? null : (record.courses.find((course) => course.id === courseId)?.label ?? null);
  const summary = summarizeStudyTime({
    sessions: filtered.map((row) => row.session),
    timeZone: record.timeZone,
    today: record.today,
    days,
  });
  const lines = formatStudyTime(summary, (date) => dayRef(date, record.today), { courseFilterLabel });
  return {
    card: null,
    lines,
    refs: [],
    detail: summary.windowSessions === 0 ? 'kayıt yok' : `${summary.windowSessions} oturum, ${minutesLabel(summary.windowMinutes)}`,
  };
}
