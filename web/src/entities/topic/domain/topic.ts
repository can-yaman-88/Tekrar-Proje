import type { IsoDate } from '@contracts/enums.contract';
import type { StudyStyle } from '@domain/study-style';

export interface Topic {
  id: string;
  courseId: string;
  title: string;
  weekNumber: number | null;
  /** Place within the syllabus week, as the syllabus listed it. */
  position: number;
  easeFactor: number;
  repetitions: number;
  /** Days between the last counted review and the next one. */
  intervalDays: number;
  nextReviewOn: IsoDate | null;
  lastReviewedAt: string | null;
  /** Only the student sets this; the planner refuses advanced work without it. */
  hasAdvancedMaterial: boolean;
  /**
   * False for a syllabus row with nothing to study ("Dersin tanıtımı"): no
   * plan work, no reviews, not counted in progress.
   */
  inStudyCycle: boolean;
  /** Optional chapter / unit label (2.10). */
  chapter?: string | null;
  /** True when the topic was skipped in class ("İşlenmedi"); planners generate no work for it. */
  notCovered?: boolean;
  /** The study style it was finished under before the student changed style; null otherwise. */
  loopStyle?: StudyStyle | null;
  /** Rollups over this topic's tasks. */
  openTasks: number;
  failedTasks: number;
  solvedProblems: number;
}


export type MasteryLevel = 'new' | 'weak' | 'learning' | 'solid';

const WEAK_EASE = 2.2;

export function masteryOf(topic: Topic): MasteryLevel {
  if (topic.failedTasks > 0 || topic.easeFactor < WEAK_EASE) return 'weak';
  if (topic.repetitions === 0 && topic.lastReviewedAt === null) return 'new';
  return topic.repetitions >= 3 && topic.easeFactor >= 2.4 ? 'solid' : 'learning';
}

export const MASTERY_LABEL: Record<MasteryLevel, string> = {
  new: 'Yeni',
  weak: 'Zayıf',
  learning: 'Öğreniliyor',
  solid: 'Sağlam',
};

export const isWeak = (topic: Topic): boolean => masteryOf(topic) === 'weak';

/** Review due on or before `today`. */
export const isReviewDue = (topic: Topic, today: IsoDate): boolean =>
  topic.nextReviewOn !== null && topic.nextReviewOn <= today;
