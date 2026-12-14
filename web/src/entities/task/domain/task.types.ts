import type { IsoDate, TaskSource, TaskStatus, TaskType } from '@contracts/enums.contract';
import type { CourseRef } from '@entities/course';

export type { TaskSource, TaskStatus, TaskType };

/** Fields the user may edit from the task detail screen. */
export interface TaskPatch {
  title: string;
  type: TaskType;
  /** Where the work came from: "Ödev" on the task's page is `homework` here. */
  source: TaskSource;
  instructions: string | null;
  dueDate: IsoDate;
  targetCount: number | null;
  completedCount: number;
  estimatedMinutes: number | null;
  confidenceLevel: number | null;
  /** Earliest day this work should appear in the daily plan; null = derived. */
  startsOn: IsoDate | null;
  /** Days the student fixed by hand: minutes per day, 0 = that day is off. */
  dayAllocations: Readonly<Record<IsoDate, number>> | null;
}

export interface Task {
  id: string;
  type: TaskType;
  title: string;
  instructions: string | null;
  targetCount: number | null;
  completedCount: number;
  /** How many of the completed questions were right; null when never reported. */
  correctCount: number | null;
  estimatedMinutes: number | null;
  dueDate: IsoDate;
  /** Earliest day the work may be scheduled; null means a week before the deadline. */
  startsOn: IsoDate | null;
  /** Days the student fixed by hand: minutes per day, 0 = that day is off. */
  dayAllocations: Readonly<Record<IsoDate, number>> | null;
  /** The task this one is a step of; null for ordinary and parent tasks. */
  parentTaskId: string | null;
  status: TaskStatus;
  confidenceLevel: number | null;
  source: TaskSource;
  /** Marked urgent by the student, by hand or in a report: first on the board. */
  isPriority: boolean;
  /** Pinned by the student or assistant: automatic planners will not move or remove it. */
  pinned: boolean;
  /** Extra task added on a topic whose study loop was already finished. */
  isExtra?: boolean;
  /** Whether a scored attempt passed (>= 60%); null when unscored. */
  scorePassed?: boolean | null;
  completedAt: string | null;
  /** Why the weekly planner chose it; null for every other kind of task. */
  planReason: string | null;
  /** weekNumber and position: the topic's place in the syllabus, for ordering a day's cards. */
  topic: { id: string; title: string; isGeneral?: boolean; weekNumber?: number; position?: number };
  course: CourseRef;
  /** PDFs, photos and links added to this task (not its topic's others). */
  attachmentCount: number;
}

/** A task with its steps, as the board shows it. */
export interface TaskGroupModel {
  task: Task;
  subtasks: Task[];
}
