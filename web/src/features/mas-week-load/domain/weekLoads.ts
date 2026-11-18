// Pure: each day's study budget, its study work, its MAS deep work and what is
// left — the weekly MAS board's load grid, "Günlere dağıt" and "Gün seç" in a
// project's pool all read the same numbers.
import type { IsoDate } from '@contracts/enums.contract';
import { dayPulse, type DayPulse } from '@domain/mas';
import type { FreeDay } from '@domain/mas-goals';
import type { Exam } from '@entities/exam';
import type { MasMilestone, MasTask } from '@entities/mas';
import { isOpen, workMinutes, type Task } from '@entities/task';
import { addDays, isoWeekday } from '@shared/lib/date';

export interface WeekDayLoad {
  date: IsoDate;
  pulse: DayPulse;
  exams: string[];
}

/** Monday to Sunday: each day's budget, study work, MAS deep work and what is left. */
export function weekLoads({
  weekStart,
  budgetByWeekday,
  studyTasks,
  masTasks,
  exams,
  days = 7,
}: {
  weekStart: IsoDate;
  budgetByWeekday: Readonly<Record<number, number>>;
  studyTasks: readonly Task[];
  masTasks: readonly MasTask[];
  exams: readonly Exam[];
  days?: number;
}): WeekDayLoad[] {
  const out: WeekDayLoad[] = [];
  for (let offset = 0; offset < days; offset++) {
    const date = addDays(weekStart, offset);
    const onDay = studyTasks.filter((task) => task.dueDate === date && (isOpen(task) || task.status === 'completed'));
    out.push({
      date,
      pulse: dayPulse({ date, capacityMinutes: budgetByWeekday[isoWeekday(date)] ?? 0, academicMinutes: workMinutes(onDay), masTasks }),
      exams: exams.filter((exam) => exam.examDate === date).map((exam) => `${exam.course.code ?? exam.course.name} — ${exam.title}`),
    });
  }
  return out;
}

/** A milestone's days as the distributor reads them: free capacity and exams. */
export const freeDaysOf = (loads: readonly WeekDayLoad[], milestone: Pick<MasMilestone, 'weekStart' | 'weekEnd'>): FreeDay[] =>
  loads
    .filter((day) => day.date >= milestone.weekStart && day.date <= milestone.weekEnd)
    .map((day) => ({ date: day.date, freeMinutes: day.pulse.freeMinutes, hasExam: day.exams.length > 0 }));

