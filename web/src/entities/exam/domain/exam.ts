import type { ExamKind, IsoDate } from '@contracts/enums.contract';
import type { CourseRef } from '@entities/course';
import { diffInDays } from '@shared/lib/date';

export interface Exam {
  id: string;
  kind: ExamKind;
  title: string;
  examDate: IsoDate;
  startTime: string | null;
  course: CourseRef;
  /** Topics linked to it: none means no readiness and no sprint plan. */
  topicCount: number;
}

export interface NewExam {
  courseId: string;
  kind: ExamKind;
  title: string;
  examDate: IsoDate;
}

/** Labs are never planned, so they are not offered when adding an exam by hand; lab exams are. */
export const SELECTABLE_EXAM_KINDS = ['midterm', 'final', 'quiz', 'lab_exam', 'other'] as const;

export const EXAM_KIND_LABEL: Record<ExamKind, string> = {
  midterm: 'Vize',
  final: 'Final',
  quiz: 'Quiz',
  lab: 'Lab',
  lab_exam: 'Lab sınavı',
  other: 'Diğer',
};

export type ExamUrgency = 'critical' | 'soon' | 'later';

export const daysUntil = (exam: Pick<Exam, 'examDate'>, today: IsoDate): number => diffInDays(today, exam.examDate);

export function examUrgency(days: number): ExamUrgency {
  if (days <= 3) return 'critical';
  if (days <= 10) return 'soon';
  return 'later';
}

/** Days until the nearest upcoming exam for each course id. */
export function nextExamDaysByCourse(exams: readonly Exam[], today: IsoDate): Map<string, number> {
  const result = new Map<string, number>();
  for (const exam of exams) {
    const days = daysUntil(exam, today);
    const current = result.get(exam.course.id);
    if (days >= 0 && (current === undefined || days < current)) result.set(exam.course.id, days);
  }
  return result;
}

/**
 * The topics of a course whose syllabus week falls inside a stretch. An open
 * end runs to the course's first or last week: "5. haftaya kadar", "6. haftadan
 * sonra". Topics outside the study loop are never put on an exam.
 */
export function topicIdsInWeeks(
  topics: readonly { id: string; weekNumber: number | null; inStudyCycle: boolean }[],
  fromWeek: number | null,
  untilWeek: number | null,
): string[] {
  if (fromWeek === null && untilWeek === null) return [];
  return topics
    .filter(
      (topic) =>
        topic.inStudyCycle &&
        topic.weekNumber !== null &&
        topic.weekNumber >= (fromWeek ?? 1) &&
        topic.weekNumber <= (untilWeek ?? Number.MAX_SAFE_INTEGER),
    )
    .map((topic) => topic.id);
}
