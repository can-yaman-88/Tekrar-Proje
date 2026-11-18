// Pure: what the MAS page shows from the rows it read. No React, no Supabase.
import type { IsoDate } from '@contracts/enums.contract';
import { dayPulse, type DayPulse } from '@domain/mas';
import type { Exam } from '@entities/exam';
import type { MasTask } from '@entities/mas';
import { isHomework, isOpen, workMinutes, type Task } from '@entities/task';
import { addDays, diffInDays } from '@shared/lib/date';

/** Günün Nabzı: the day's study budget, split into study, MAS deep work and what is left. */
export function todaysPulse({
  today,
  capacityMinutes,
  studyTasks,
  masTasks,
}: {
  today: IsoDate;
  capacityMinutes: number;
  studyTasks: readonly Task[];
  masTasks: readonly MasTask[];
}): DayPulse {
  const onDay = studyTasks.filter((task) => task.dueDate === today && (isOpen(task) || task.status === 'completed'));
  return dayPulse({ date: today, capacityMinutes, academicMinutes: workMinutes(onDay), masTasks });
}

/** The pulse bar's three segments, as shares of whichever is larger: the budget or what the day holds. */
export function pulseSegments(pulse: DayPulse): { academic: number; deep: number; free: number; over: number } {
  const whole = Math.max(pulse.capacityMinutes, pulse.academicMinutes + pulse.deepMinutes, 1);
  const share = (minutes: number) => Math.round((minutes / whole) * 1000) / 10;
  return {
    academic: share(pulse.academicMinutes),
    deep: share(pulse.deepMinutes),
    free: share(pulse.freeMinutes),
    over: share(pulse.overMinutes),
  };
}

export interface AcademicBridge {
  /** Open study work due today (overdue included). */
  todayOpenCount: number;
  todayOpenMinutes: number;
  overdueCount: number;
  /** Homework due within the week, nearest first. */
  deadlines: { id: string; title: string; course: string; dueDate: IsoDate; days: number }[];
  /** Exams within 14 days, nearest first. */
  exams: { id: string; title: string; course: string; examDate: IsoDate; days: number }[];
}

const BRIDGE_DEADLINE_DAYS = 7;
const BRIDGE_EXAM_DAYS = 14;
const MAX_ROWS = 4;

/** 🎓 Akademik Köprü: the study side through glass — counts and dates, nothing to tick. */
export function academicBridge({
  today,
  studyTasks,
  exams,
}: {
  today: IsoDate;
  studyTasks: readonly Task[];
  exams: readonly Exam[];
}): AcademicBridge {
  const due = studyTasks.filter((task) => isOpen(task) && task.dueDate <= today);
  const deadlineEnd = addDays(today, BRIDGE_DEADLINE_DAYS);
  return {
    todayOpenCount: due.filter((task) => task.parentTaskId === null || !due.some((other) => other.id === task.parentTaskId)).length,
    todayOpenMinutes: workMinutes(due),
    overdueCount: due.filter((task) => task.dueDate < today && task.parentTaskId === null).length,
    deadlines: studyTasks
      .filter((task) => isOpen(task) && isHomework(task) && task.parentTaskId === null && task.dueDate >= today && task.dueDate <= deadlineEnd)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, MAX_ROWS)
      .map((task) => ({
        id: task.id,
        title: task.title,
        course: task.course.code ?? task.course.name,
        dueDate: task.dueDate,
        days: diffInDays(today, task.dueDate),
      })),
    exams: exams
      .map((exam) => ({ exam, days: diffInDays(today, exam.examDate) }))
      .filter(({ days }) => days >= 0 && days <= BRIDGE_EXAM_DAYS)
      .sort((a, b) => a.days - b.days)
      .slice(0, MAX_ROWS)
      .map(({ exam, days }) => ({
        id: exam.id,
        title: exam.title,
        course: exam.course.code ?? exam.course.name,
        examDate: exam.examDate,
        days,
      })),
  };
}
