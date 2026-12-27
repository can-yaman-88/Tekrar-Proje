import type { IsoDate } from '@contracts/enums.contract';
import { courseAccent, courseLabel } from '@entities/course';
import { type Exam } from '@entities/exam';
import { isHomework, isOpen, type Task } from '@entities/task';
import { examPath, taskPath } from '@shared/config';
import { diffInDays, formatDayShort } from '@shared/lib/date';

export interface UpcomingItem {
  key: string;
  kind: 'exam' | 'deadline';
  title: string;
  course: string;
  accent: string;
  to: string;
  date: IsoDate;
  /** "Bugün", "Yarın", "5 gün". */
  countdown: string;
  /** "Çar 31 Ara", with the hour when it is known. */
  dayLabel: string;
  isClose: boolean;
}

const countdownOf = (days: number): string => (days <= 0 ? 'Bugün' : days === 1 ? 'Yarın' : `${days} gün`);

/** Exams and hand-ins still ahead, the nearest first; on the same day the exam leads. */
export function upcomingOf(exams: readonly Exam[], tasks: readonly Task[], today: IsoDate): UpcomingItem[] {
  const item = (kind: UpcomingItem['kind'], id: string, title: string, course: Task['course'], date: IsoDate, to: string, hour?: string | null): UpcomingItem => {
    const days = diffInDays(today, date);
    return {
      key: `${kind}-${id}`,
      kind,
      title,
      course: courseLabel(course),
      accent: courseAccent(course),
      to,
      date,
      countdown: countdownOf(days),
      dayLabel: hour ? `${formatDayShort(date)}, ${hour.slice(0, 5)}` : formatDayShort(date),
      isClose: days <= 2,
    };
  };
  return [
    ...exams.filter((exam) => exam.examDate >= today).map((exam) => item('exam', exam.id, exam.title, exam.course, exam.examDate, examPath(exam.id), exam.startTime)),
    ...tasks
      .filter((task) => isHomework(task) && isOpen(task) && task.parentTaskId === null && task.dueDate >= today)
      .map((task) => item('deadline', task.id, task.title, task.course, task.dueDate, taskPath(task.id))),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? 0 : a.kind === 'exam' ? -1 : 1));
}
