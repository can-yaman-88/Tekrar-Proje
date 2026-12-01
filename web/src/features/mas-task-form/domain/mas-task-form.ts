import type { IsoDate } from '@contracts/enums.contract';
import { MAS_DEFAULT_MINUTES, MAS_TITLE_MAX, type MasChecklistItem, type MasPriority } from '@contracts/mas.contract';
import { clampMasMinutes, defaultConsumesCapacity } from '@domain/mas';
import { timeOfDay } from '@domain/mas-day';
import type { MasTask, MasTaskChanges, NewMasTask } from '@entities/mas';
import { addDays } from '@shared/lib/date';

/** What the form holds while the student types. */
export interface MasTaskForm {
  title: string;
  note: string;
  projectId: string | null;
  scheduledDate: IsoDate | null;
  dueDate: IsoDate | null;
  minutes: number;
  consumesCapacity: boolean;
  /** Once the student flips the switch, a project change no longer flips it back. */
  capacityTouched: boolean;
  /** The weekly milestone it serves (W… on the page), or none. */
  milestoneId: string | null;
  /** A page of its project, or none. */
  pageId: string | null;
  /** Günüm: the time of day ("HH:MM", or as typed), only with a day. */
  startTime: string;
  priority: MasPriority;
  checklist: MasChecklistItem[];
}

/** A weekly milestone a task can serve, as the picker shows it. */
export interface MilestoneOption {
  id: string;
  /** "W2" where the command box knows it by that name. */
  handle: string | null;
  title: string;
  goalId: string;
  goalTitle: string;
  /** "M1" */
  goalHandle: string | null;
  /** The goal's project: picking the milestone fills it in when the task has none. */
  projectId: string | null;
  weekNumber: number;
  weekStart: IsoDate;
  weekEnd: IsoDate;
}

/** What a new task starts with when it is added from a day or a milestone. */
export interface MasTaskDefaults {
  scheduledDate?: IsoDate | null;
  milestoneId?: string | null;
  projectId?: string | null;
  pageId?: string | null;
  /** A slot picked on the day's timeline. */
  startTime?: string | null;
}

export const MINUTE_CHOICES = [15, 30, 45, 60, 90, 120, 180] as const;

export function emptyMasTaskForm(today: IsoDate, projectId: string | null = null, defaults: MasTaskDefaults = {}): MasTaskForm {
  const project = defaults.projectId !== undefined ? defaults.projectId : projectId;
  return {
    title: '',
    note: '',
    projectId: project,
    scheduledDate: defaults.scheduledDate !== undefined ? defaults.scheduledDate : today,
    dueDate: null,
    minutes: MAS_DEFAULT_MINUTES,
    // Work toward a milestone is deep work; otherwise the project decides.
    consumesCapacity: defaults.milestoneId ? true : defaultConsumesCapacity(project),
    capacityTouched: false,
    milestoneId: defaults.milestoneId ?? null,
    pageId: defaults.pageId ?? null,
    startTime: defaults.startTime ?? '',
    priority: 0,
    checklist: [],
  };
}

export function formFromTask(task: MasTask): MasTaskForm {
  return {
    title: task.title,
    note: task.note ?? '',
    projectId: task.projectId,
    scheduledDate: task.scheduledDate,
    dueDate: task.dueDate,
    minutes: task.estimatedMinutes,
    consumesCapacity: task.consumesCapacity,
    capacityTouched: true,
    milestoneId: task.milestoneId,
    pageId: task.pageId,
    startTime: task.startTime ?? '',
    priority: task.priority,
    checklist: task.checklist,
  };
}

/** A new project: the "takes study time" switch follows it until the student sets it; a page of the old one is left. */
export function withProject(form: MasTaskForm, projectId: string | null): MasTaskForm {
  return {
    ...form,
    projectId,
    pageId: projectId === form.projectId ? form.pageId : null,
    consumesCapacity: form.capacityTouched ? form.consumesCapacity : defaultConsumesCapacity(projectId),
  };
}

/**
 * A milestone picked: the task serves that week. It takes the goal's project
 * when it has none, and — untouched — becomes deep work.
 */
export function withMilestone(form: MasTaskForm, milestone: Pick<MilestoneOption, 'id' | 'projectId'> | null): MasTaskForm {
  if (milestone === null) return { ...form, milestoneId: null };
  const projected = form.projectId === null && milestone.projectId !== null ? withProject(form, milestone.projectId) : form;
  return {
    ...projected,
    milestoneId: milestone.id,
    consumesCapacity: projected.capacityTouched ? projected.consumesCapacity : true,
  };
}

export function validateMasTaskForm(form: MasTaskForm): string | null {
  const title = form.title.trim();
  if (!title) return 'Göreve bir ad ver.';
  if (title.length > MAS_TITLE_MAX) return `Ad en çok ${MAS_TITLE_MAX} karakter olabilir.`;
  if (form.dueDate && form.scheduledDate && form.dueDate < form.scheduledDate) return 'Son gün, planlanan günden önce olamaz.';
  if (form.startTime.trim() && timeOfDay(form.startTime) === null) return 'Saat "09:30" gibi yazılmalı.';
  if (form.startTime.trim() && form.scheduledDate === null) return 'Saat vermek için önce bir gün seç.';
  return null;
}

export function toNewMasTask(form: MasTaskForm, id: string): NewMasTask {
  return {
    id,
    projectId: form.projectId,
    title: form.title.trim(),
    note: form.note.trim() || null,
    scheduledDate: form.scheduledDate,
    dueDate: form.dueDate,
    estimatedMinutes: clampMasMinutes(form.minutes),
    consumesCapacity: form.consumesCapacity,
    milestoneId: form.milestoneId,
    pageId: form.pageId,
    startTime: form.scheduledDate ? timeOfDay(form.startTime) : null,
    priority: form.priority,
    checklist: form.checklist.filter((item) => item.text.trim()).map((item) => ({ ...item, text: item.text.trim() })),
  };
}

export function toMasTaskChanges(form: MasTaskForm): MasTaskChanges {
  const { id: _id, ...changes } = toNewMasTask(form, '');
  return changes;
}

export type DayChoice = 'today' | 'tomorrow' | 'none' | 'other';

export function dayChoiceOf(date: IsoDate | null, today: IsoDate): DayChoice {
  if (date === null) return 'none';
  if (date === today) return 'today';
  if (date === addDays(today, 1)) return 'tomorrow';
  return 'other';
}

export function dateOfChoice(choice: Exclude<DayChoice, 'other'>, today: IsoDate): IsoDate | null {
  if (choice === 'none') return null;
  return choice === 'today' ? today : addDays(today, 1);
}
