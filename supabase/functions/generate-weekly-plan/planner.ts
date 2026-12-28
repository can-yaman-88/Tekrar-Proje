// Deterministic weekly planning around the student's own study loop.
//
// The loop (see study-cycle.ts) decides WHAT a topic needs next; scoring decides
// WHICH topics are urgent, with every course taking its turn; the class
// timetable decides WHEN — work lands on the days that course is actually
// taught. No LLM is involved here; the model only rewords the finished plan.
//
// Two things are deliberately out of scope, because the student handles them
// alone: laboratory hours and school quizzes. Neither produces work, and
// neither steers the schedule.
//
// The student steers the rest (see directives.ts): which courses get more or
// nothing, which topics must happen, how heavy the week is, which days are
// off, which end of the week fills first. Every one of those is a setting
// read here; the order of the loop and "never on a day already behind" are
// not negotiable.
import type { ExamKind, IsoDate, StudyStep, TaskType } from '../_shared/contracts/enums.contract.ts';
import type { PlanDirectives } from '../_shared/contracts/weekly-plan.contract.ts';
import {
  academicBudget,
  type CapacitySource,
  DEFAULT_DAILY_CAPACITY,
  planningBudget,
  sideWorkNote,
} from '../_shared/domain/capacity.ts';
import { addDays, diffInDays, isoWeekday } from '../_shared/domain/dates.ts';
import { moduleClosedText } from '../_shared/domain/modules.ts';
import { isLoopFinished } from '../_shared/domain/study-loop.ts';
import { doneBy, isStepCovered, ORIGINAL_STYLE, STUDY_STYLE, type StudyStyle } from '../_shared/domain/study-style.ts';
import { bySyllabusOrder } from '../_shared/domain/syllabus-order.ts';
import { isTaughtBy, teachingWeekOf } from '../_shared/domain/term.ts';
import { planDeadlineWork } from '../_shared/domain/workload.ts';
import { EMPTY_DIRECTIVES } from './directives.ts';
import {
  effortOf,
  firstCycleOf,
  REVIEW_CYCLE,
  SAME_DAY_OR_LATER_STEPS,
  stepCopy,
  taskTypeOf,
} from './study-cycle.ts';

export interface PlanTopic {
  id: string;
  title: string;
  courseId: string;
  courseLabel: string;
  weekNumber: number | null;
  /** Place within its week, as the syllabus lists it. */
  position: number;
  easeFactor: number;
  repetitions: number;
  nextReviewOn: IsoDate | null;
  lastReviewedAt: string | null;
  /** Study steps really finished for this topic (never a skipped one). */
  completedSteps: readonly StudyStep[];
  /** topics.loop_style: the study style it was finished under, when the student has changed style since. */
  loopStyle?: string | null;
  /**
   * Steps the student removed without doing them (taskRemovals keepLoop): not
   * planned again on their own, but not done either — the loop does not end
   * on them and the topic is not "known" by them.
   */
  skippedSteps?: readonly StudyStep[];
  /** Study steps that already have an open task — never scheduled twice. */
  openSteps: readonly StudyStep[];
  /** Tasks failed in the recent past — a strong signal to revisit. */
  recentFailures: number;
  /** The student stated they have harder problems for this topic. */
  hasAdvancedMaterial: boolean;
  /** An open task created from a teacher's file covers this topic's practice. */
  hasTeacherMaterial: boolean;
  /** A review task is already waiting: a second one is never planned beside it. */
  hasOpenReview: boolean;
  /** Spaced reviews are suppressed before this date (2.6). */
  reviewSuppressedUntil?: IsoDate | null;
}

export interface PlanExam {
  id: string;
  courseId: string;
  kind: ExamKind;
  title: string;
  examDate: IsoDate;
  topicIds: string[];
}

/** A course the student plans without topics: one sitting a week on the course as a whole. */
export interface PlanGeneralCourse {
  courseId: string;
  courseLabel: string;
  courseName: string;
  /** The course's hidden "Genel" topic, which the task hangs on. */
  topicId: string;
}

/** Minutes of class per ISO weekday (labs included: they still fill the day). */
export type ClassLoad = Readonly<Record<number, number>>;

/** Teaching days per course, ISO weekday, labs excluded. */
export type CourseClassDays = Readonly<Record<string, readonly number[]>>;

export interface PlanSlot {
  topicId: string;
  courseId: string;
  courseLabel: string;
  topicTitle: string;
  type: TaskType;
  step: StudyStep;
  targetCount: number | null;
  estimatedMinutes: number;
  dueDate: IsoDate;
  /** Why it was scheduled — drives the prompt and the fallback wording. */
  reason: 'cycle' | 'review' | 'exam' | 'weak' | 'new';
  /**
   * The concept page and the Feynman page of one topic share this key and
   * become a single learning task with two steps. null for work that stands
   * on its own — the quiz, the advanced problems, a lone Feynman page.
   */
  learningGroupKey: string | null;
  title: string;
  instructions: string;
  /** Why this topic made the week, in Turkish: what "Neden bu görev?" shows. */
  why: string;
}

/** Homework already on the board, with a deadline of its own. */
export interface PlanCommitment {
  id: string;
  dueDate: IsoDate;
  startsOn: IsoDate | null;
  remainingMinutes: number;
}

export interface PlanInput {
  weekStart: IsoDate;
  /**
   * The day planning starts from. A plan made mid-week only fills the days
   * still ahead; untouched work on the days behind is replaced and its topics
   * are planned again from here. Defaults to weekStart.
   */
  today?: IsoDate;
  topics: readonly PlanTopic[];
  exams: readonly PlanExam[];
  /** Courses without topics that still get a sitting this week; one already planned or done is left out. */
  generalCourses?: readonly PlanGeneralCourse[];
  /** Work with its own deadline; it takes its share of the week first. */
  commitments?: readonly PlanCommitment[];
  classLoad?: ClassLoad;
  courseClassDays?: CourseClassDays;
  /** Minutes of study per ISO weekday, learned from what the student finishes. */
  capacityByWeekday?: Readonly<Record<number, number>>;
  /** Days with a lasting budget of their own ("17–20 Aralık 60 dk", H6): it wins over everything but the daily ceiling. */
  dateBudgets?: Readonly<Record<IsoDate, number>>;
  /**
   * Where each weekday's number came from. A learned or hand-set budget is the
   * student's real day, classes included, so class hours are not taken off it
   * a second time. Weekdays without a source are treated as a guess.
   */
  capacitySources?: Readonly<Record<number, CapacitySource>>;
  /** Days the student never studies on: no work lands there, whatever else says so. */
  blockedWeekdays?: readonly number[];
  /**
   * The Monday-of-week-1 for each course (its own, or the semester's). A topic
   * whose week has not come yet is not studied: its lecture has not happened.
   */
  termStartByCourse?: Readonly<Record<string, IsoDate | null>>;
  /** Flat fallback for weekdays with no history. */
  dailyCapacityMinutes?: number;
  /** What the student asked of this week (and of every week). */
  directives?: PlanDirectives;
  /** Plan only these days: one day planned again, the rest of the week untouched. */
  onlyDates?: readonly IsoDate[];
  /**
   * Minutes of open work that stays on each day — work the student touched,
   * their own tasks, reviews. The plan fills what is left of the day.
   */
  bookedMinutesByDate?: Readonly<Record<IsoDate, number>>;
  /** Cards that stay on each day, counted against a daily task limit. */
  bookedCardsByDate?: Readonly<Record<IsoDate, number>>;
  /**
   * MAS deep work (side projects that take study time) on each day. It comes
   * off the day's usual budget; a number the student gave for that very day
   * is about study time and stays as it is.
   */
  sideReservedByDate?: Readonly<Record<IsoDate, number>>;
  /** False when the student turned Aralıklı tekrar off: the week gets no review. Defaults to on. */
  reviewsOpen?: boolean;
  /** How the student studies a topic: the steps, their order, size and words. */
  studyStyle?: StudyStyle;
}

export interface PlanResult {
  weekStart: IsoDate;
  weekEnd: IsoDate;
  slots: PlanSlot[];
  notes: string[];
}

const DAYS = 7;
/** A sitting on a course without topics: an hour, or what a full week still has room for. */
const GENERAL_MINUTES = [60, 45, 30] as const;
const MAX_TOPICS_PER_WEEK = 10;
/** The longest loop (concept page, Feynman page, quiz) and the optional harder set. */
const MAX_STEPS_PER_TOPIC = 4;

/** Weekly labs and quizzes are the student's own business; major exams and lab exams steer the plan. */
const PLANNED_EXAM_KINDS: ReadonlySet<ExamKind> = new Set<ExamKind>(['midterm', 'final', 'lab_exam', 'other']);

interface TopicPlan {
  topic: PlanTopic;
  score: number;
  steps: StudyStep[];
  isReview: boolean;
  reason: PlanSlot['reason'];
  /** The student said this topic must happen this week. */
  pinned: boolean;
  /** Its course was given more of the week. */
  focus: boolean;
  /** The exam the student is preparing for that covers it. */
  focusedExam: PlanExam | null;
  /** The nearest exam that weighs on it, if any. */
  pressingExam: PlanExam | null;
  /** A review brought in before its own week, because the student asked. */
  pulledReview: boolean;
}

function examPressure(daysAway: number): number {
  if (daysAway < 0) return 0;
  if (daysAway <= 3) return 40;
  if (daysAway <= 7) return 30;
  if (daysAway <= 14) return 20;
  if (daysAway <= 21) return 10;
  return 0;
}

/** The shared definition, by the student's study style. */
const finishedFirstCycle = (topic: PlanTopic, style: StudyStyle): boolean =>
  isLoopFinished(topic.completedSteps, style, topic.loopStyle);

/**
 * What this topic needs next, in the order of the student's study style. Never
 * skips ahead: in the original style the Feynman page waits for the concept
 * page — the two are one sitting — and the quiz waits for the Feynman page,
 * which is what makes it recall. A step whose job another one did (work from
 * before a change of style) is not asked for again. The harder set is a last
 * task in the same batch, and only when the student said they have one.
 *
 * A step the student skips this week holds back the ones after it: skipping
 * the Feynman page does not bring the quiz forward to test a page never written.
 */
function stepsFor(
  topic: PlanTopic,
  reviewDue: boolean,
  style: StudyStyle,
  skip: readonly StudyStep[] = [],
): { steps: StudyStep[]; isReview: boolean } {
  if (finishedFirstCycle(topic, style)) {
    if (reviewDue) {
      // One review task, never a second beside one already waiting.
      return { steps: topic.hasOpenReview ? [] : [...REVIEW_CYCLE], isReview: true };
    }
    // A finished loop rests until its review is due. Only the harder set is
    // still owed, and only when the student said they have one. A concept page
    // the topic was finished without is not brought back week after week.
    const owesAdvanced =
      topic.hasAdvancedMaterial &&
      !skip.includes('advanced_problems') &&
      !topic.completedSteps.includes('advanced_problems') &&
      !(topic.skippedSteps ?? []).includes('advanced_problems') &&
      !topic.openSteps.includes('advanced_problems');
    return { steps: owesAdvanced ? ['advanced_problems'] : [], isReview: false };
  }

  const steps: StudyStep[] = [];
  for (const step of firstCycleOf(style)) {
    if (step === 'advanced_problems' && !topic.hasAdvancedMaterial) continue;
    if (isStepCovered(style, step, topic.completedSteps)) continue;
    // Removed by the student with keepLoop: left out, the rest of the loop goes on.
    if ((topic.skippedSteps ?? []).includes(step)) continue;
    if (doneBy(style, step).some((other) => topic.openSteps.includes(other))) break; // work already waiting: don't pile on
    if (skip.includes(step)) break; // the loop never jumps over a step
    steps.push(step);
  }
  return { steps, isReview: false };
}

/** An exam the student is preparing for covers its linked topics, or its whole course when none are linked. */
const examCovers = (exam: PlanExam, topic: PlanTopic): boolean =>
  exam.topicIds.length > 0 ? exam.topicIds.includes(topic.id) : exam.courseId === topic.courseId;

function planTopic(
  topic: PlanTopic,
  exams: readonly PlanExam[],
  weekStart: IsoDate,
  weekEnd: IsoDate,
  d: PlanDirectives,
  reviewsOpen: boolean,
  style: StudyStyle,
): TopicPlan | null {
  let bestPressure = 0;
  let pressingExam: PlanExam | null = null;
  for (const exam of exams) {
    if (exam.courseId !== topic.courseId) continue;
    const linked = exam.topicIds.includes(topic.id);
    const pressure = examPressure(diffInDays(weekStart, exam.examDate)) * (linked ? 1 : 0.5);
    if (pressure > bestPressure) {
      bestPressure = pressure;
      pressingExam = exam;
    }
  }

  const pinned = d.pinnedTopicIds.includes(topic.id);
  const focus = d.focusCourseIds.includes(topic.courseId);
  const focusedExam = exams.find((exam) => d.examFocusIds.includes(exam.id) && examCovers(exam, topic)) ?? null;

  // "Tekrarları öne al" reaches a week further; "ertele" plans none; a topic
  // the student singled out gets its review whenever its loop is done.
  // A review suppressed via taskRemovals.suppressUntil (2.6) is never generated before that date.
  const reviewHorizon = d.reviews === 'prioritize' ? addDays(weekEnd, 7) : weekEnd;
  const reviewSuppressed =
    topic.reviewSuppressedUntil !== null &&
    topic.reviewSuppressedUntil !== undefined &&
    topic.reviewSuppressedUntil > weekEnd;
  const scheduled = topic.nextReviewOn !== null && topic.nextReviewOn <= weekEnd;
  const reviewDue =
    reviewsOpen &&
    !reviewSuppressed &&
    ((d.reviews !== 'postpone' && topic.nextReviewOn !== null && topic.nextReviewOn <= reviewHorizon) ||
      ((pinned || focusedExam !== null) && finishedFirstCycle(topic, style)));
  const overdueReview = topic.nextReviewOn !== null && topic.nextReviewOn < weekStart;
  const { steps, isReview } = stepsFor(topic, reviewDue, style, d.skipSteps);
  if (steps.length === 0) return null;

  const neverStudied = topic.completedSteps.length === 0;
  const score =
    bestPressure +
    (reviewDue ? 25 : 0) +
    (overdueReview ? 10 : 0) +
    (topic.easeFactor < 2.2 ? 15 : 0) +
    Math.min(20, topic.recentFailures * 10) +
    (neverStudied ? 12 : 0) +
    // A half-finished loop is worth more than an untouched one: finish what you started.
    (!neverStudied && !isReview ? 18 : 0) +
    (isReview && d.reviews === 'prioritize' ? 30 : 0) +
    (focusedExam !== null ? 50 : 0) +
    (focus ? 10 : 0) +
    (pinned ? 1000 : 0);

  if (score <= 0) return null;

  const reason: PlanSlot['reason'] = isReview
    ? 'review'
    : focusedExam !== null
      ? 'exam'
      : topic.recentFailures > 0 || topic.easeFactor < 2.2
        ? 'weak'
        : bestPressure >= 30
          ? 'exam'
          : neverStudied
            ? 'new'
            : 'cycle';

  return {
    topic,
    score,
    steps: steps.slice(0, MAX_STEPS_PER_TOPIC),
    isReview,
    reason,
    pinned,
    focus,
    focusedExam,
    pressingExam,
    pulledReview: isReview && !scheduled,
  };
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const dayLabel = (date: IsoDate): string => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1] ?? ''}`;

/** "Neden bu görev?" — the planner's own reason first, then whatever the student asked that put it here. */
function explain(plan: TopicPlan, weekStart: IsoDate): string {
  const { topic } = plan;
  const parts: string[] = [];
  switch (plan.reason) {
    case 'review':
      parts.push(
        topic.nextReviewOn === null
          ? 'Döngüsü bitti; tekrar zamanı.'
          : topic.nextReviewOn < weekStart
            ? `Tekrarı ${dayLabel(topic.nextReviewOn)} tarihinden beri bekliyor.`
            : `Tekrar zamanı: ${dayLabel(topic.nextReviewOn)}.`,
      );
      break;
    case 'exam': {
      const exam = plan.focusedExam ?? plan.pressingExam;
      if (exam) {
        const days = diffInDays(weekStart, exam.examDate);
        parts.push(`${exam.title} ${dayLabel(exam.examDate)} tarihinde${days > 0 ? ` (${days} gün kaldı)` : ''}.`);
      } else parts.push('Sınavı yaklaşıyor.');
      break;
    }
    case 'weak':
      parts.push(
        topic.recentFailures > 0
          ? 'Son haftalarda bu konuda takıldın; yeniden ele alınıyor.'
          : 'Akılda tutması zor bir konu; daha sık dönülüyor.',
      );
      break;
    case 'new':
      parts.push('Dersi işlendi, henüz başlanmadı.');
      break;
    case 'cycle':
      parts.push('Yarım kalan döngüsünü tamamlıyor.');
      break;
  }
  if (plan.pinned) parts.push('İsteğin: bu hafta mutlaka bitsin.');
  if (plan.focusedExam && plan.reason !== 'exam') parts.push(`İsteğin: ${plan.focusedExam.title} hazırlığı.`);
  if (plan.focusedExam && plan.reason === 'exam') parts.push('İsteğin: sınav hazırlığı.');
  if (plan.focus) parts.push('İsteğin: bu derse ağırlık.');
  if (plan.pulledReview && !plan.pinned && !plan.focusedExam) parts.push('İsteğin: tekrarlar öne alındı.');
  return parts.join(' ');
}

/**
 * More urgent first. Equal urgency goes in syllabus order: week 2 before
 * week 6, whatever the topics are called. Ties across courses keep a fixed,
 * name-blind order.
 */
const byUrgency = (a: TopicPlan, b: TopicPlan): number =>
  b.score - a.score ||
  bySyllabusOrder(a.topic, b.topic) ||
  a.topic.courseId.localeCompare(b.topic.courseId) ||
  a.topic.id.localeCompare(b.topic.id);

/**
 * Every course takes a turn: each round, each course puts forward its most
 * urgent remaining topic, and the round goes in order of urgency. The order is
 * also the order the week's minutes are handed out in.
 *
 * It used to be one list by score alone. One course with a midterm three weeks
 * out and a few half-finished topics outscored every new topic of every other
 * course, took all ten places and the whole week's time, and the rest of the
 * timetable never got a single task. The last week before an exam is the
 * sprint's job, not this one's.
 *
 * A course the student leaned on puts forward more than one topic a turn
 * (`turnSize`), and a topic they pinned skips the queue altogether.
 */
function takeTurns(plans: readonly TopicPlan[], limit: number, turnSize: (courseId: string) => number): TopicPlan[] {
  const pinned = plans.filter((plan) => plan.pinned).sort(byUrgency);
  const queues = new Map<string, TopicPlan[]>();
  for (const plan of plans.filter((p) => !p.pinned).sort(byUrgency)) {
    queues.set(plan.topic.courseId, [...(queues.get(plan.topic.courseId) ?? []), plan]);
  }

  const order: TopicPlan[] = [];
  const room = Math.max(0, limit - pinned.length);
  for (let round = 0; order.length < room; round++) {
    const turn = [...queues.entries()]
      .flatMap(([courseId, queue]) => {
        const size = turnSize(courseId);
        return queue.slice(round * size, (round + 1) * size);
      })
      .sort(byUrgency);
    if (turn.length === 0) break;
    order.push(...turn);
  }
  return [...pinned, ...order.slice(0, room)];
}

export function planWeek({
  weekStart,
  today = weekStart,
  topics,
  exams,
  generalCourses = [],
  commitments,
  classLoad,
  courseClassDays,
  capacityByWeekday,
  dateBudgets = {},
  capacitySources,
  blockedWeekdays = [],
  termStartByCourse = {},
  dailyCapacityMinutes,
  directives: d = EMPTY_DIRECTIVES,
  onlyDates,
  bookedMinutesByDate = {},
  bookedCardsByDate = {},
  sideReservedByDate = {},
  reviewsOpen = true,
  studyStyle = ORIGINAL_STYLE,
}: PlanInput): PlanResult {
  const fallbackCapacity = dailyCapacityMinutes ?? DEFAULT_DAILY_CAPACITY;
  const weekEnd = addDays(weekStart, DAYS - 1);
  const notes: string[] = [];
  const { sameSitting } = STUDY_STYLE[studyStyle];

  // Quizzes and labs never enter planning.
  const plannedExams = exams.filter((exam) => PLANNED_EXAM_KINDS.has(exam.kind));

  // A topic not taught yet has nothing to write up. Work already started on it
  // (a step done, a step open, a review scheduled) is the student's own signal
  // that it has been covered, and is never held back — and neither is a topic
  // the student pinned: they know their own lectures.
  const pinnedIds = new Set(d.pinnedTopicIds);
  const untouched = (topic: PlanTopic) =>
    topic.completedSteps.length === 0 &&
    (topic.skippedSteps ?? []).length === 0 &&
    topic.openSteps.length === 0 &&
    topic.nextReviewOn === null;
  const notYetTaught = topics.filter(
    (topic) =>
      !pinnedIds.has(topic.id) &&
      untouched(topic) &&
      !isTaughtBy(topic.weekNumber, termStartByCourse[topic.courseId] ?? null, weekEnd),
  );
  const heldBack = new Set(notYetTaught.map((topic) => topic.id));
  if (notYetTaught.length > 0) {
    notes.push(`${notYetTaught.length} konu henüz işlenmediği için plana alınmadı; ders haftası gelince girecek.`);
  }

  // Asked for by name while the part is off: said once, never weekly.
  if (!reviewsOpen && d.reviews === 'prioritize') notes.push(`Tekrarlar plana konmadı: ${moduleClosedText('spaced_review')}`);

  // What the student left out of this week. A pinned topic is in whatever else
  // was said about its course: it was named on purpose.
  const shareTotal = d.courseShares.reduce((sum, share) => sum + share.percent, 0);
  const sharedCourses = new Set(d.courseShares.map((share) => share.courseId));
  const wanted = (topic: PlanTopic): boolean => {
    if (pinnedIds.has(topic.id)) return true;
    if (d.excludedTopicIds.includes(topic.id)) return false;
    if (d.frozenCourseIds.includes(topic.courseId)) return false;
    if (d.onlyCourseIds.length > 0 && !d.onlyCourseIds.includes(topic.courseId)) return false;
    // Shares that add up to the whole week leave nothing for a course not named.
    if (shareTotal >= 100 && !sharedCourses.has(topic.courseId)) return false;
    if (d.noNewTopics && untouched(topic)) return false;
    return true;
  };

  const candidates = topics
    .filter((topic) => !heldBack.has(topic.id) && wanted(topic))
    .map((topic) => planTopic(topic, plannedExams, weekStart, weekEnd, d, reviewsOpen, studyStyle))
    .filter((plan): plan is TopicPlan => plan !== null);

  // A course leaned on — by name, or through the exam being prepared for —
  // puts forward two topics a turn; a share of the week puts forward as many
  // as that share is worth against an even split.
  const courseCount = Math.max(1, new Set(candidates.map((plan) => plan.topic.courseId)).size);
  const shareOf = new Map(d.courseShares.map((share) => [share.courseId, share.percent]));
  const examCourses = new Set(
    plannedExams.filter((exam) => d.examFocusIds.includes(exam.id)).map((exam) => exam.courseId),
  );
  const turnSize = (courseId: string): number => {
    const share = shareOf.get(courseId);
    if (share !== undefined) return Math.max(1, Math.round(share / (100 / courseCount)));
    return d.focusCourseIds.includes(courseId) || examCourses.has(courseId) ? 2 : 1;
  };
  const topicLimit = d.maxTopics ?? Math.max(MAX_TOPICS_PER_WEEK, d.minTopics ?? 0);
  const planned = takeTurns(candidates, topicLimit, turnSize);

  for (const id of d.pinnedTopicIds) {
    if (planned.some((plan) => plan.topic.id === id)) continue;
    const topic = topics.find((t) => t.id === id);
    if (topic) notes.push(`“${topic.title}” için bu hafta yapılacak adım yok: işi zaten tahtada ya da tamamlanmış.`);
  }

  const generals = generalCourses.filter(
    (course) =>
      !d.frozenCourseIds.includes(course.courseId) &&
      (d.onlyCourseIds.length === 0 || d.onlyCourseIds.includes(course.courseId)) &&
      (shareTotal < 100 || sharedCourses.has(course.courseId)),
  );

  if (planned.length === 0 && generals.length === 0) {
    notes.push(
      topics.length === 0
        ? 'Derslerinde planlanacak konu yok. Ders sayfasından konularını ekle ya da dersi konusuz planla.'
        : heldBack.size === topics.length
          ? 'Bu hafta için işlenmiş konu yok; ders haftaları gelince plana girecekler.'
          : 'Planlanacak uygun konu bulunamadı; açık görevlerin zaten var.',
    );
    return { weekStart, weekEnd, slots: [], notes };
  }

  // Exam days are for sitting the exam, not for new work; a day the student
  // has closed is worth nothing (it used to be floored back up to half an
  // hour, so "pazarları çalışamam" still got Sunday work); and days already
  // behind are for nothing at all: work planned onto yesterday is overdue the
  // moment it is written. A day off this week is closed like any other; a day
  // the student gave hours to this week is open, whatever it usually is.
  const examDays = new Set(plannedExams.map((exam) => exam.examDate));
  // "Sınavdan önceki gün yeni konu yok": the eve of an exam is for that course's
  // review, so its new topics go to another day. Other courses are not held back.
  const examEves = new Set(
    d.noNewTopicBeforeExam ? plannedExams.map((exam) => `${exam.courseId}|${addDays(exam.examDate, -1)}`) : [],
  );
  const closed = new Set(blockedWeekdays);
  const budgetOf = new Map(d.dayBudgets.map((budget) => [budget.weekday, budget]));
  const isClosed = (day: IsoDate) => {
    const ownDay = dateBudgets[day];
    if (ownDay !== undefined) return ownDay <= 0;
    const weekday = isoWeekday(day);
    if (d.closedWeekdays.includes(weekday)) return true;
    if ((budgetOf.get(weekday)?.minutes ?? 0) > 0) return false;
    return closed.has(weekday) || (capacityByWeekday !== undefined && capacityByWeekday[weekday] === 0);
  };
  const openDays = Array.from({ length: DAYS }, (_, i) => addDays(weekStart, i)).filter(
    (day) => day >= today && !examDays.has(day) && !isClosed(day),
  );
  // One day planned again: the rest of the week still holds its homework.
  const days = onlyDates ? openDays.filter((day) => onlyDates.includes(day)) : openDays;
  if (days.length === 0) {
    notes.push(
      today > weekEnd
        ? 'Bu haftanın planlanacak günü kalmadı.'
        : onlyDates
          ? 'Seçilen gün kapalı, sınav günü ya da geçmişte kaldı; plan oluşturulmadı.'
          : 'Bu hafta kalan günlerin tamamı sınav günü ya da kapalı; plan oluşturulmadı.',
    );
    return { weekStart, weekEnd, slots: [], notes };
  }

  // Class hours (labs included) eat into a budget that is only a guess; a
  // learned or hand-set day already is the student's real day. A number the
  // student gave for this very day is taken as it is; "hafif/ağır" scales the
  // usual one. A daily ceiling caps the day with what already stays on it.
  const narrowedBySide = new Map<IsoDate, number>();
  const remaining = new Map(
    openDays.map((day) => {
      const weekday = isoWeekday(day);
      const own = budgetOf.get(weekday);
      let budget: number;
      const ownDay = dateBudgets[day];
      if (ownDay !== undefined) {
        budget = ownDay;
      } else if (own?.minutes != null) {
        budget = own.minutes;
      } else {
        const minutes = capacityByWeekday?.[weekday] ?? fallbackCapacity;
        const source = capacitySources?.[weekday] ?? 'default';
        budget = Math.round(
          planningBudget({ minutes, source }, classLoad?.[weekday] ?? 0) * (d.intensity ?? 1) * (own?.scale ?? 1),
        );
        // MAS deep work holds part of the day: the study plan gets the rest.
        const side = Math.max(0, sideReservedByDate[day] ?? 0);
        if (side > 0 && budget > 0) {
          narrowedBySide.set(day, side);
          budget = academicBudget(budget, side);
        }
      }
      if (d.dailyMaxMinutes !== null) budget = Math.min(budget, d.dailyMaxMinutes);
      return [day, Math.max(0, budget - (bookedMinutesByDate[day] ?? 0))];
    }),
  );

  // Said out loud, so a thin day does not look like the planner's whim.
  for (const day of days) {
    const side = narrowedBySide.get(day);
    if (side !== undefined) notes.push(sideWorkNote(day, side));
  }

  // Homework answers to a date the student did not choose, so it is booked
  // before the loop: the study plan fills what is left, not the other way
  // round. Same arithmetic the app shows on the task card.
  let reservedForHomework = 0;
  if (commitments && commitments.length > 0) {
    const reserved = planDeadlineWork({
      today: openDays[0] ?? today,
      days: openDays.map((date) => ({
        date,
        capacityMinutes: remaining.get(date) ?? 0,
        committedMinutes: 0,
      })),
      tasks: commitments.map((commitment) => ({
        id: commitment.id,
        dueDate: commitment.dueDate,
        startsOn: commitment.startsOn,
        remainingMinutes: commitment.remainingMinutes,
        remainingCount: null,
        minutesPerUnit: null,
      })),
    });
    for (const share of reserved.shares) {
      remaining.set(share.date, Math.max(0, (remaining.get(share.date) ?? 0) - share.minutes));
      if (days.includes(share.date)) reservedForHomework += share.minutes;
    }
  }

  // "Fizik %50": a course's share of the minutes this plan hands out. Courses
  // not named split what the named ones leave.
  const OTHERS = '';
  const shareCap = new Map<string, number>();
  if (d.courseShares.length > 0) {
    const total = days.reduce((sum, day) => sum + (remaining.get(day) ?? 0), 0);
    for (const share of d.courseShares) shareCap.set(share.courseId, Math.round((total * share.percent) / 100));
    shareCap.set(OTHERS, Math.round((total * Math.max(0, 100 - shareTotal)) / 100));
  }
  const shareUsed = new Map<string, number>();
  const bucketOf = (courseId: string) => (shareCap.has(courseId) ? courseId : OTHERS);

  const cards = new Map(days.map((day) => [day, bookedCardsByDate[day] ?? 0]));
  const roomForCard = (day: IsoDate) => d.dailyMaxTasks === null || (cards.get(day) ?? 0) < d.dailyMaxTasks;

  const slots: PlanSlot[] = [];
  let skippedForCapacity = 0;
  let skippedForShare = 0;
  let usedFallbackDay = false;
  let usedTeacherMaterial = false;
  /** New topics that a full week could only have put on the eve of their exam. */
  const heldFromEve = new Set<string>();

  let splitPairs = 0;

  /** One topic's batches, placed one at a time and in order. */
  interface TopicPlacement {
    courseId: string;
    pinned: boolean;
    /** Batches not yet placed. Empty once the topic is done, or once one did not fit. */
    pending: StudyStep[][];
    placeNext: () => void;
  }
  const placements: TopicPlacement[] = [];

  // Spreading follows the timetable; "haftanın başına/sonuna topla" fills the
  // week from one end, whichever course it is.
  const followTimetable = !d.ignoreClassDays && d.fill === 'spread';
  const byFill = d.fill === 'back' ? [...days].reverse() : days;

  for (const plan of planned) {
    // Work lands on the days that course is taught: a Wednesday–Friday course
    // gets its steps on Wednesday and Friday, in that order.
    const teachingDays = courseClassDays?.[plan.topic.courseId] ?? [];
    const taughtOn = days.filter((day) => teachingDays.includes(isoWeekday(day)));
    const preferred = followTimetable ? taughtOn : [];
    const ordered = preferred.length > 0 ? preferred : byFill;
    const why = explain(plan, weekStart);

    // Steps of one sitting (the concept page and the Feynman page) are placed
    // as one batch. The quiz is its own task: the same day or a later one,
    // never before what it follows.
    const batches: StudyStep[][] = [];
    const sameDay = plan.steps.filter((step) => sameSitting.includes(step));
    if (sameDay.length > 0) batches.push(sameDay);
    for (const step of plan.steps) {
      if (!sameSitting.includes(step)) batches.push([step]);
    }

    // A review is a recall test after a gap: doing it before the day it is due
    // only shortens the gap. It waits for that day (an overdue one goes first);
    // one brought in from next week goes as late in this one as it can.
    // A topic taught this very week is written up after its lecture: on the
    // course's first class day of the week, not on the Monday before it.
    const termStart = termStartByCourse[plan.topic.courseId] ?? null;
    const taughtThisWeek =
      !plan.isReview &&
      untouched(plan.topic) &&
      plan.topic.weekNumber !== null &&
      termStart !== null &&
      plan.topic.weekNumber === teachingWeekOf(termStart, weekStart);
    const firstClassDay = taughtOn.length > 0 ? days.indexOf(taughtOn[0] as IsoDate) : 0;
    const reviewDay = (due: IsoDate, hardFloor: boolean): number => {
      const index = days.findIndex((day) => day >= due);
      if (index >= 0 || hardFloor || !plan.pulledReview) return index;
      return plan.pinned || plan.focusedExam ? 0 : Math.max(0, days.length - 3);
    };
    const suppressedUntil = plan.topic.reviewSuppressedUntil ?? null;
    const reviewFloor =
      suppressedUntil !== null && (plan.topic.nextReviewOn === null || suppressedUntil > plan.topic.nextReviewOn)
        ? { date: suppressedUntil, hard: true }
        : plan.topic.nextReviewOn !== null && plan.topic.nextReviewOn > weekStart
          ? { date: plan.topic.nextReviewOn, hard: false }
          : null;
    const notBefore =
      plan.isReview && reviewFloor !== null
        ? reviewDay(reviewFloor.date, reviewFloor.hard)
        : taughtThisWeek
          ? firstClassDay
          : 0;
    if (notBefore < 0) continue; // its day is closed or an exam day; the daily review job picks it up

    let lastIndex = -1; // steps never run backwards in time
    let cursor = 0; // round-robin across the course's own days

    // One key per topic per cycle: the pair keeps it even when the two halves
    // end up on different days, because they are still one piece of work.
    const pairKey = `${plan.topic.id}:${plan.isReview ? 'review' : 'first'}`;

    const place = (steps: readonly StudyStep[], minIndex: number, groupKey: string | null): number | null => {
      const minutes = steps.reduce((total, step) => total + effortOf(step, plan.isReview, studyStyle).minutes, 0);
      const hasRoom = (candidate: IsoDate) => (remaining.get(candidate) ?? 0) >= minutes && roomForCard(candidate);
      const isNewTopic = !plan.isReview && untouched(plan.topic);
      const onExamEve = (candidate: IsoDate) => isNewTopic && examEves.has(`${plan.topic.courseId}|${candidate}`);
      const fits = (candidate: IsoDate) => hasRoom(candidate) && !onExamEve(candidate);

      let day: IsoDate | null = null;
      for (let offset = 0; offset < ordered.length; offset++) {
        const candidate = ordered[(cursor + offset) % ordered.length] as IsoDate;
        if (days.indexOf(candidate) < minIndex) continue;
        if (!fits(candidate)) continue;
        day = candidate;
        // Only spreading moves on; filling from one end starts there every time.
        if (d.fill === 'spread') cursor = (cursor + offset + 1) % ordered.length;
        break;
      }

      // The course's own days are full: any remaining day beats postponing.
      if (day === null && preferred.length > 0) {
        day = days.find((candidate, i) => i >= minIndex && fits(candidate)) ?? null;
        if (day !== null) usedFallbackDay = true;
      }
      if (day === null) {
        if (days.some((candidate, i) => i >= minIndex && hasRoom(candidate) && onExamEve(candidate))) heldFromEve.add(plan.topic.id);
        return null;
      }

      remaining.set(day, (remaining.get(day) ?? 0) - minutes);
      cards.set(day, (cards.get(day) ?? 0) + 1);
      const bucket = bucketOf(plan.topic.courseId);
      shareUsed.set(bucket, (shareUsed.get(bucket) ?? 0) + minutes);
      for (const step of steps) {
        const effort = effortOf(step, plan.isReview, studyStyle);
        const useTeacherMaterial = step === 'quiz' && plan.topic.hasTeacherMaterial && !plan.isReview;
        usedTeacherMaterial ||= useTeacherMaterial;
        slots.push({
          topicId: plan.topic.id,
          courseId: plan.topic.courseId,
          courseLabel: plan.topic.courseLabel,
          topicTitle: plan.topic.title,
          type: taskTypeOf(step, plan.isReview),
          step,
          targetCount: effort.targetCount,
          estimatedMinutes: effort.minutes,
          dueDate: day,
          reason: plan.reason,
          learningGroupKey: groupKey,
          why,
          ...stepCopy(step, plan.topic.title, { isReview: plan.isReview, useTeacherMaterial, style: studyStyle }),
        });
      }
      return days.indexOf(day);
    };

    const placement: TopicPlacement = {
      courseId: plan.topic.courseId,
      pinned: plan.pinned,
      pending: batches,
      placeNext: () => {
        const [batch, ...rest] = placement.pending;
        if (!batch) return;
        placement.pending = rest;

        // A course that has had its share of the week waits for the next one.
        if (shareCap.size > 0) {
          const bucket = bucketOf(plan.topic.courseId);
          const minutes = batch.reduce((total, step) => total + effortOf(step, plan.isReview, studyStyle).minutes, 0);
          if ((shareUsed.get(bucket) ?? 0) + minutes > (shareCap.get(bucket) ?? 0)) {
            skippedForShare++;
            placement.pending = [];
            return;
          }
        }

        // Steps never run backwards in time, nor before the topic's own first
        // day; the quiz may share the page's day, and tries that day first —
        // the earliest day that keeps the order.
        const minIndex = Math.max(notBefore, lastIndex);
        if (d.fill === 'spread' && lastIndex >= 0 && batch.some((step) => SAME_DAY_OR_LATER_STEPS.includes(step))) {
          const position = ordered.indexOf(days[lastIndex] as IsoDate);
          if (position >= 0) cursor = position;
        }

        // Only a real pair is a group; a batch of one is just a task.
        const groupKey = batch.length > 1 && batch.every((step) => sameSitting.includes(step)) ? pairKey : null;
        const placed = place(batch, minIndex, groupKey);
        if (placed !== null) {
          lastIndex = placed;
          return;
        }

        // No single day can hold the pair. Splitting them is worse than dropping
        // the week's work, so they go on separate days and the student is told.
        if (batch.length > 1) {
          let index = minIndex;
          let anyPlaced = false;
          for (const step of batch) {
            const single = place([step], index, groupKey);
            if (single === null) break;
            index = single;
            lastIndex = single;
            anyPlaced = true;
          }
          if (anyPlaced) {
            splitPairs++;
            return;
          }
        }

        skippedForCapacity++;
        placement.pending = []; // the rest of this topic's loop waits for next week
      },
    };
    placements.push(placement);
  }

  // What the student pinned goes in whole, before anything else.
  for (const placement of placements) {
    if (!placement.pinned) continue;
    while (placement.pending.length > 0) placement.placeNext();
  }

  // Every course's first sitting goes in before anyone's quiz. With an hour a
  // day, a week holds five full loops; a sixth course came last in the turn
  // order and got nothing at all. Now a quiz waits instead, and next week it
  // is a half-finished topic, which goes first. A course leaned on gets as
  // many first sittings as it has places in a turn.
  const started = new Map<string, number>();
  for (const placement of placements) {
    if (placement.pinned) continue;
    const count = started.get(placement.courseId) ?? 0;
    if (count >= turnSize(placement.courseId)) continue;
    started.set(placement.courseId, count + 1);
    placement.placeNext();
  }

  // A course without topics gets its one sitting before anyone's quiz too: on
  // its own class day with the most room, or on the emptiest day of the week.
  for (const course of generals) {
    const teachingDays = courseClassDays?.[course.courseId] ?? [];
    const taughtOn = followTimetable ? days.filter((day) => teachingDays.includes(isoWeekday(day))) : [];
    const roomiest = (among: readonly IsoDate[], minutes: number): IsoDate | null =>
      among
        .filter((day) => (remaining.get(day) ?? 0) >= minutes && roomForCard(day))
        .sort((a, b) => (remaining.get(b) ?? 0) - (remaining.get(a) ?? 0) || a.localeCompare(b))[0] ?? null;
    let placed = false;
    for (const minutes of GENERAL_MINUTES) {
      const day = roomiest(taughtOn, minutes) ?? roomiest(days, minutes);
      if (day === null) continue;
      remaining.set(day, (remaining.get(day) ?? 0) - minutes);
      cards.set(day, (cards.get(day) ?? 0) + 1);
      const bucket = bucketOf(course.courseId);
      shareUsed.set(bucket, (shareUsed.get(bucket) ?? 0) + minutes);
      slots.push({
        topicId: course.topicId,
        courseId: course.courseId,
        courseLabel: course.courseLabel,
        topicTitle: course.courseName,
        type: 'concept_review',
        step: 'concept_note',
        targetCount: null,
        estimatedMinutes: minutes,
        dueDate: day,
        reason: 'cycle',
        learningGroupKey: null,
        title: `${course.courseName}: haftalık çalışma`.slice(0, 200),
        instructions: 'Bu haftanın ders notlarını gözden geçir, anlamadığın yerleri işaretle ve birkaç soru çöz.',
        why: 'Bu dersi konusuz planlıyorsun: haftada bir genel çalışma.',
      });
      placed = true;
      break;
    }
    if (!placed) skippedForCapacity++;
  }

  for (const placement of placements) {
    while (placement.pending.length > 0) placement.placeNext();
  }

  if (splitPairs > 0) {
    notes.push(`${splitPairs} konuda konsept ve Feynman aynı güne sığmadı, ayrı günlere konuldu.`);
  }
  if (reservedForHomework > 0) {
    notes.push(`Ödevler için ${reservedForHomework} dakika ayrıldı; plan kalan boşluğa kuruldu.`);
  }
  if (skippedForCapacity > 0) {
    notes.push(
      onlyDates
        ? `${skippedForCapacity} adım bu güne sığmadı; haftanın diğer günlerine dokunulmadı.`
        : d.dailyMaxTasks !== null || d.dailyMaxMinutes !== null || d.intensity !== null
          ? `${skippedForCapacity} adım bu haftanın sınırlarına sığmadı, gelecek haftaya kaldı.`
          : `${skippedForCapacity} adım haftalık kapasiteye sığmadı, gelecek haftaya kaldı.`,
    );
  }
  if (heldFromEve.size > 0) {
    notes.push(`${heldFromEve.size} yeni konu yalnızca sınavdan önceki güne sığıyordu; kuralın gereği o güne konmadı.`);
  }
  if (skippedForShare > 0) {
    notes.push(`${skippedForShare} adım dersinin bu haftaki payı dolduğu için gelecek haftaya kaldı.`);
  }
  if (usedFallbackDay) {
    notes.push('Bazı adımlar ders günlerine sığmadı, haftanın diğer günlerine dağıtıldı.');
  }
  if (d.minTopics !== null) {
    const topicsPlaced = new Set(slots.map((slot) => slot.topicId)).size;
    if (topicsPlaced < d.minTopics) {
      notes.push(`İstediğin ${d.minTopics} konunun ${topicsPlaced} tanesi sığdı ya da planlanmaya hazırdı.`);
    }
  }
  if (usedTeacherMaterial) {
    notes.push(
      studyStyle === 'feynman'
        ? 'Hocanın yüklediği materyal olan konularda otomasyon sınavı yerine o materyal planlandı.'
        : 'Hocanın yüklediği materyal olan konularda 10 soru yerine o materyal planlandı.',
    );
  }

  slots.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  return { weekStart, weekEnd, slots, notes };
}

/** Deterministic Turkish copy, used as-is when the LLM is unavailable. */
export function fallbackCopy(slot: PlanSlot): { title: string; instructions: string } {
  return { title: slot.title, instructions: slot.instructions };
}
