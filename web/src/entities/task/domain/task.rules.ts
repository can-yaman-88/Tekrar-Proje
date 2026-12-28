// Pure business rules for tasks — no React, no Supabase.
import type { IsoDate, StudyStep } from '@contracts/enums.contract';
import { ORIGINAL_STYLE, STUDY_STYLE, type StudyStyle } from '@domain/study-style';
import { diffInDays } from '@shared/lib/date';
import type { Task, TaskSource, TaskStatus, TaskType } from './task.types';

export const isOpen = (task: Pick<Task, 'status'>): boolean =>
  task.status === 'pending' || task.status === 'in_progress';

export const isOverdue = (task: Pick<Task, 'status' | 'dueDate'>, today: IsoDate): boolean =>
  isOpen(task) && task.dueDate < today;

/** Work the student was given, with a deadline of its own. */
export const HOMEWORK_SOURCES: readonly TaskSource[] = ['homework', 'ai_attachment'];

export const isHomework = (task: Pick<Task, 'source'>): boolean => HOMEWORK_SOURCES.includes(task.source);

/** Work the review schedule put on the board: finishing it asks how it went. */
export const isReviewTask = (task: Pick<Task, 'source'>): boolean => task.source === 'spaced_repetition';

/**
 * A pre-exam mixed set: the container whose steps are one topic each. It is
 * finished by scoring each topic, not by ticking the box.
 */
export const isMixedSet = (task: Pick<Task, 'type' | 'parentTaskId'>): boolean =>
  task.type === 'mock_exam' && task.parentTaskId === null;

/**
 * Work that has to be spread over the days before its deadline.
 *
 * Only homework qualifies: the weekly planner already chose a day for every
 * loop task, and pulling those forward would undo its work. A homework's
 * deadline, on the other hand, comes from outside and says nothing about when
 * to sit down for it.
 */
export const isDeadlineWork = (task: Pick<Task, 'source' | 'status' | 'dueDate'>, today: IsoDate): boolean =>
  isOpen(task) && task.dueDate > today && isHomework(task);

export function progressRatio(task: Pick<Task, 'status' | 'targetCount' | 'completedCount'>): number {
  if (task.status === 'completed') return 1;
  if (!task.targetCount) return 0;
  return Math.min(1, task.completedCount / task.targetCount);
}

/** Tapping the checkbox toggles completion; un-completing keeps partial progress visible. */
export function nextStatusOnToggle(task: Pick<Task, 'status' | 'completedCount'>): TaskStatus {
  if (task.status === 'completed') return task.completedCount > 0 ? 'in_progress' : 'pending';
  return 'completed';
}

export function withStatus(task: Task, status: TaskStatus, now: Date = new Date()): Task {
  return { ...task, status, completedAt: status === 'completed' ? now.toISOString() : null };
}

const TYPE_WEIGHT: Record<TaskType, number> = {
  mock_exam: 4,
  // A learning task opens with the concept page, so it is worth what one is.
  learning: 2,
  // The loop's own order: finishing a started topic beats starting a new one.
  advanced_problems: 4,
  feynman: 4,
  quiz: 3,
  concept_note: 2,
  problem_set: 3,
  derivation: 3,
  spaced_review: 2,
  concept_review: 1,
};

/**
 * Higher = do first. Overdue work dominates, then exam proximity, then
 * low self-reported confidence, then task type.
 */
export function priorityScore(task: Task, today: IsoDate, daysToNextExam: number | null): number {
  const overdueDays = Math.max(0, diffInDays(task.dueDate, today));
  const examPressure = daysToNextExam === null ? 0 : Math.max(0, 14 - daysToNextExam) * 2;
  const confidenceGap = task.confidenceLevel === null ? 0 : (5 - task.confidenceLevel) * 3;
  // Homework answers to a date someone else set, so it climbs as that date
  // approaches — but never above work that is already late.
  const deadlinePressure = isHomework(task)
    ? Math.max(0, DEADLINE_HORIZON_DAYS - Math.max(0, diffInDays(today, task.dueDate))) * 3
    : 0;
  // Urgent is the student's own word on what comes first, and it outranks
  // every pressure the app can infer — lateness included.
  const urgency = task.isPriority ? URGENT_BONUS : 0;
  return urgency + overdueDays * 10 + examPressure + confidenceGap + deadlinePressure + TYPE_WEIGHT[task.type];
}

/** Larger than any score the other pressures reach in practice. */
const URGENT_BONUS = 1_000;

/** Beyond this many days a deadline exerts no pull on today's order. */
const DEADLINE_HORIZON_DAYS = 8;

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  pending: 'Bekliyor',
  in_progress: 'Devam ediyor',
  completed: 'Tamamlandı',
  failed: 'Takıldım',
  rescheduled: 'Ertelendi',
  skipped: 'Atlandı',
};

/** Statuses the user can set by hand; `rescheduled` is only produced by check-ins. */
export const EDITABLE_TASK_STATUSES = ['pending', 'in_progress', 'completed', 'failed', 'skipped'] as const;

/**
 * Tasks are shown under four labels: the three steps of the study loop, plus
 * homework. Older task types (and the harder problem set) fold into the label
 * that matches what they ask for.
 */
export type TaskGroup = 'concepts' | 'quiz' | 'feynman' | 'homework';

export const TASK_GROUPS: readonly TaskGroup[] = ['concepts', 'quiz', 'feynman', 'homework'];

/** The label's word, in the student's own study style: "Feynman" is only said to one who works that way. */
export function taskGroupLabel(group: TaskGroup, style: StudyStyle = ORIGINAL_STYLE): string {
  if (group === 'homework') return 'Ödev';
  return STUDY_STYLE[style].steps[STEP_BY_GROUP[group]].tag;
}

/** The loop step each label stands for. */
export const STEP_BY_GROUP = { concepts: 'concept_note', quiz: 'quiz', feynman: 'feynman' } as const satisfies Record<
  Exclude<TaskGroup, 'homework'>,
  StudyStep
>;

const GROUP_BY_TYPE: Record<TaskType, TaskGroup> = {
  concept_note: 'concepts',
  concept_review: 'concepts',
  learning: 'concepts',
  quiz: 'quiz',
  advanced_problems: 'quiz',
  problem_set: 'quiz',
  mock_exam: 'quiz',
  feynman: 'feynman',
  derivation: 'feynman',
  // A review is five questions on the topic: question solving, not a page.
  spaced_review: 'quiz',
};

/**
 * Homework is told apart by where it came from, not by its type: a problem set
 * the teacher set and a problem set the planner invented are the same type but
 * a different kind of obligation.
 */
export const taskGroupOf = (task: Pick<Task, 'type' | 'source'>): TaskGroup =>
  isHomework(task) ? 'homework' : GROUP_BY_TYPE[task.type];

/**
 * Every label a card answers to.
 *
 * A homework card is "Ödev" and nothing else: its steps are parts of the same
 * homework, and the card says "Ödev" — so it is found under that chip only.
 *
 * Any other card answers to its own label and to the kind of each step it
 * shows: a learning card is labelled "Concepts", yet half of it is the Feynman
 * page, and filtering by one task's label alone hid every grouped Feynman page
 * from the "Feynman" chip. A step never makes such a card "Ödev": the chip
 * would then hold cards that say "Concepts" or "Feynman" on their face.
 */
export const cardGroupsOf = (
  card: Pick<Task, 'type' | 'source'>,
  steps: readonly Pick<Task, 'type' | 'source'>[] = [],
): Set<TaskGroup> =>
  isHomework(card) ? new Set(['homework']) : new Set([GROUP_BY_TYPE[card.type], ...steps.map((step) => GROUP_BY_TYPE[step.type])]);

/** The task type each label creates when the user picks it by hand. */
export type EditableTaskType = 'concept_note' | 'quiz' | 'feynman';

/** Homework keeps whatever type it has; only the loop's labels name a type. */
export const TASK_TYPE_BY_GROUP: Record<Exclude<TaskGroup, 'homework'>, EditableTaskType> = {
  concepts: 'concept_note',
  quiz: 'quiz',
  feynman: 'feynman',
};

/** The label a task's own words suggest: "ödev / proje" → Ödev, "feynman" → Feynman, "soru / test" → Sınav, else Concepts. */
export function guessTaskGroup(title: string): TaskGroup {
  const folded = title.toLocaleLowerCase('tr');
  if (/ödev|teslim|proje|rapor|homework|assignment/.test(folded)) return 'homework';
  if (/feynman|anlat/.test(folded)) return 'feynman';
  if (/soru|test|quiz|sınav|problem/.test(folded)) return 'quiz';
  return 'concepts';
}

/**
 * What a new task of a label is stored as. Homework keeps the plain problem
 * type and carries its mark in the source: it was given, with a deadline.
 */
export const newTaskKind = (group: TaskGroup): { type: TaskType; source: 'manual' | 'homework' } =>
  group === 'homework' ? { type: 'problem_set', source: 'homework' } : { type: TASK_TYPE_BY_GROUP[group], source: 'manual' };

/** The one word a task goes by on its card, its page and its topic: "Ödev", "Feynman", "Sınav · ileri seviye"… */
export const taskLabelOf = (task: Pick<Task, 'type' | 'source'>, style: StudyStyle = ORIGINAL_STYLE): string =>
  isHomework(task) ? taskGroupLabel('homework') : taskTypeLabel(task.type, style);

/**
 * What picking a label on the task's page writes.
 *
 * "Ödev" is where the work came from (it was given, with a deadline), so it
 * changes the source and keeps the type. A loop label on homework takes the
 * homework mark off — the student says it is their own study, not something
 * they were given. A type is only rewritten when the label really changes:
 * saving a date must not turn a learning card into a concept page.
 */
export function relabelTask(
  task: Pick<Task, 'type' | 'source'>,
  label: TaskGroup,
): { type: TaskType; source: TaskSource } {
  if (label === taskGroupOf(task)) return { type: task.type, source: task.source };
  if (label === 'homework') return { type: task.type, source: 'homework' };
  return {
    type: GROUP_BY_TYPE[task.type] === label ? task.type : TASK_TYPE_BY_GROUP[label],
    source: isHomework(task) ? 'manual' : task.source,
  };
}

/** Kinds of work that are no step of the loop: the same word in every style. */
const OWN_LABEL: Partial<Record<TaskType, string>> = {
  learning: 'Öğrenme',
  mock_exam: 'Karışık set',
  spaced_review: 'Tekrar',
};

function taskTypeLabel(type: TaskType, style: StudyStyle): string {
  const own = OWN_LABEL[type];
  if (own !== undefined) return own;
  if (type === 'advanced_problems') return STUDY_STYLE[style].steps.advanced_problems.tag;
  return taskGroupLabel(GROUP_BY_TYPE[type], style);
}

/**
 * Minutes of work in a list, each piece counted once. A container (a learning
 * card, a group homework) carries the same minutes as its steps, so where its
 * steps are in the list they count and it does not; a container whose steps
 * have no estimate of their own (a mixed set) counts its own.
 */
export function workMinutes(tasks: readonly Pick<Task, 'id' | 'parentTaskId' | 'estimatedMinutes'>[]): number {
  const ids = new Set(tasks.map((task) => task.id));
  const stepMinutes = new Map<string, number>();
  for (const task of tasks) {
    if (task.parentTaskId === null || !ids.has(task.parentTaskId)) continue;
    stepMinutes.set(task.parentTaskId, (stepMinutes.get(task.parentTaskId) ?? 0) + (task.estimatedMinutes ?? 0));
  }
  let total = 0;
  for (const task of tasks) {
    if (task.parentTaskId !== null && ids.has(task.parentTaskId)) continue;
    const steps = stepMinutes.get(task.id);
    total += steps !== undefined && steps > 0 ? steps : (task.estimatedMinutes ?? 0);
  }
  return total;
}
