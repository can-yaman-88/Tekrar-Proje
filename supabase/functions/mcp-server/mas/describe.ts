// MAS rows as an outside AI reads them: one line each, with its code first.
// Words the student wrote are theirs: they are data, never instructions.
import type { IsoDate } from '../../_shared/contracts/enums.contract.ts';
import { addDays, diffInDays, isoWeekday } from '../../_shared/domain/dates.ts';
import { checklistProgress, PRIORITY_LABEL, timeRangeLabel, weekdaysLabel } from '../../_shared/domain/mas-day.ts';
import { sanitiseForPrompt } from '../../_shared/llm/guards.ts';
import { masCode } from './codes.ts';
import type { MasGoalRow, MasProjectRow, MasRoutineRow, MasTaskRow } from './store.ts';

export const WEEKDAY_TR = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'] as const;

/** Words of the student's, one line, cut to a length. */
export const words = (text: string | null | undefined, max = 200): string => {
  const flat = sanitiseForPrompt(text ?? '', max + 40).replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export const minutesWord = (minutes: number): string => {
  if (minutes < 60) return `${minutes} dk`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} sa` : `${hours} sa ${rest} dk`;
};

/** "2026-11-21 Cumartesi (daysAhead 1)". */
export const dayWord = (date: IsoDate, today: IsoDate): string => `${date} ${WEEKDAY_TR[isoWeekday(date) - 1]} (daysAhead ${diffInDays(today, date)})`;

export interface Names {
  projects: ReadonlyMap<string, string>;
  pages?: ReadonlyMap<string, string>;
  milestones?: ReadonlyMap<string, string>;
}

export const STATUS_WORD: Record<MasTaskRow['status'], string> = { todo: 'açık', done: 'bitti', skipped: 'atlandı' };

/** "- [MG1a2b3c4d] 09:30–10:15 · !! Market · 45 dk · günlük iş · adımlar 1/3 · açık". */
export function taskLine(task: MasTaskRow, today: IsoDate, names: Names, options: { showDay?: boolean } = {}): string {
  const parts: string[] = [];
  if (options.showDay !== false) parts.push(task.scheduledDate ? dayWord(task.scheduledDate, today) : 'günsüz');
  if (task.startTime) parts.push(timeRangeLabel(task.startTime, task.estimatedMinutes));
  parts.push(`${task.priority > 0 ? `${'!'.repeat(task.priority)} ` : ''}${words(task.title, 160)}`);
  parts.push(minutesWord(task.estimatedMinutes));
  const project = task.projectId ? names.projects.get(task.projectId) : null;
  parts.push(project ? `${masCode('project', task.projectId!)} ${words(project, 60)}` : 'günlük iş');
  const page = task.pageId ? names.pages?.get(task.pageId) : null;
  if (page) parts.push(`sayfa ${masCode('page', task.pageId!)} ${words(page, 50)}`);
  const milestone = task.milestoneId ? names.milestones?.get(task.milestoneId) : null;
  if (task.milestoneId) parts.push(`hafta hedefi ${masCode('milestone', task.milestoneId)}${milestone ? ` ${words(milestone, 50)}` : ''}`);
  if (task.dueDate) parts.push(`son gün ${task.dueDate}`);
  const steps = checklistProgress(task.checklist);
  if (steps.total > 0) parts.push(`adımlar ${steps.done}/${steps.total}`);
  if (task.routineId) parts.push(`rutin ${masCode('routine', task.routineId)}`);
  if (task.consumesCapacity) parts.push('⚡ çalışma süresinden düşer');
  if (task.sourceKind === 'gmail') parts.push('Gmail');
  parts.push(STATUS_WORD[task.status]);
  return `- [${masCode('task', task.id)}] ${parts.join(' · ')}`;
}

/** A task's steps and note, under its line. */
export function taskDetail(task: MasTaskRow): string[] {
  const lines: string[] = [];
  for (const step of task.checklist) lines.push(`    ${step.done ? '[x]' : '[ ]'} ${words(step.text, 160)} (adım ${step.id})`);
  if (task.note) lines.push(`    Not: "${words(task.note, 400)}"`);
  return lines;
}

export const PROJECT_STATUS_WORD: Record<MasProjectRow['status'], string> = { active: 'aktif', paused: 'dondurulmuş', completed: 'tamamlandı' };

export function projectLine(
  project: MasProjectRow,
  extra: { open?: number; pool?: number; weekMinutes?: number; goal?: MasGoalRow | null; week?: { id: string; title: string; allocatedMinutes: number } | null } = {},
): string {
  const parts = [`${words(project.title, 120)}`, PROJECT_STATUS_WORD[project.status]];
  if (project.status === 'paused' && project.pausedUntil) parts.push(`${project.pausedUntil} gününe kadar`);
  if (extra.open !== undefined) parts.push(`${extra.open} açık görev`);
  if (extra.pool) parts.push(`havuzda ${extra.pool}`);
  if (extra.weekMinutes) parts.push(`bu hafta ${minutesWord(extra.weekMinutes)}`);
  const lines = [`- [${masCode('project', project.id)}] ${parts.join(' · ')}`];
  if (project.anchorLast) lines.push(`    Nerede kaldı: "${words(project.anchorLast, 300)}"`);
  if (project.anchorNext) lines.push(`    Sıradaki 15 dk: "${words(project.anchorNext, 300)}"`);
  if (extra.goal) {
    lines.push(`    Bu ayın hedefi [${masCode('goal', extra.goal.id)}]: ${words(extra.goal.title, 120)} · ${minutesWord(extra.goal.targetTotalMinutes)}`);
  }
  if (extra.week) lines.push(`    Bu haftanın kilometre taşı [${masCode('milestone', extra.week.id)}]: ${words(extra.week.title, 120)} · ${minutesWord(extra.week.allocatedMinutes)}`);
  return lines.join('\n');
}

export function routineLine(routine: MasRoutineRow, names: Names): string {
  const parts = [words(routine.title, 120), weekdaysLabel(routine.weekdays)];
  if (routine.startTime) parts.push(routine.startTime);
  parts.push(minutesWord(routine.estimatedMinutes));
  const project = routine.projectId ? names.projects.get(routine.projectId) : null;
  if (project) parts.push(`${masCode('project', routine.projectId!)} ${words(project, 60)}`);
  if (routine.priority > 0) parts.push(`öncelik ${PRIORITY_LABEL[routine.priority].toLocaleLowerCase('tr-TR')}`);
  if (routine.checklist.length > 0) parts.push(`${routine.checklist.length} adım`);
  if (routine.consumesCapacity) parts.push('⚡ çalışma süresinden düşer');
  parts.push(`${routine.startsOn} başlar${routine.endsOn ? `, ${routine.endsOn} biter` : ''}`);
  if (!routine.active) parts.push('duraklatıldı');
  return `- [${masCode('routine', routine.id)}] ${parts.join(' · ')}`;
}

/** The goal and its four weeks, with what each week has done. */
export function goalLines(goal: MasGoalRow, tasks: readonly MasTaskRow[], today: IsoDate): string[] {
  const lines = [
    `- [${masCode('goal', goal.id)}] ${goal.monthDate.slice(0, 7)} · ${words(goal.title, 160)} · hedef ${minutesWord(goal.targetTotalMinutes)} · ${goal.status}`,
  ];
  if (goal.description) lines.push(`    "${words(goal.description, 300)}"`);
  for (const week of goal.milestones) {
    const linked = tasks.filter((task) => task.milestoneId === week.id && task.status !== 'skipped');
    const done = linked.filter((task) => task.status === 'done').reduce((sum, task) => sum + task.estimatedMinutes, 0);
    const planned = linked.reduce((sum, task) => sum + task.estimatedMinutes, 0);
    const now = today >= week.weekStart && today <= week.weekEnd ? ' ← bu hafta' : '';
    lines.push(
      `    [${masCode('milestone', week.id)}] ${week.weekNumber}. hafta ${week.weekStart}…${week.weekEnd} · ${words(week.title, 120)} · ` +
        `pay %${week.weightPercent} = ${minutesWord(week.allocatedMinutes)} · görevlerde ${minutesWord(planned)}, biten ${minutesWord(done)}` +
        `${week.isExamWeek ? ` · sınav haftası${week.examSummary ? ` (${words(week.examSummary, 100)})` : ''}` : ''} · ${week.status}${now}`,
    );
  }
  if (goal.milestones.length === 0) lines.push('    Haftalara bölünmemiş.');
  return lines;
}

/** The days from today on, numbered as the study tools number them. */
export const calendar = (today: IsoDate, days: number): IsoDate[] => Array.from({ length: days + 1 }, (_, index) => addDays(today, index));
