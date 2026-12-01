// Pure: the routine form — what it holds while the student types, and what it writes.
import type { IsoDate } from '@contracts/enums.contract';
import { MAS_DEFAULT_MINUTES, MAS_TITLE_MAX, type MasChecklistItem, type MasPriority } from '@contracts/mas.contract';
import { clampMasMinutes, defaultConsumesCapacity } from '@domain/mas';
import { timeOfDay } from '@domain/mas-day';
import type { MasRoutine, MasRoutineChanges, NewMasRoutine } from '@entities/mas';

export interface RoutineForm {
  title: string;
  note: string;
  projectId: string | null;
  weekdays: number[];
  startTime: string;
  minutes: number;
  consumesCapacity: boolean;
  capacityTouched: boolean;
  priority: MasPriority;
  checklist: MasChecklistItem[];
  startsOn: IsoDate;
  endsOn: IsoDate | null;
  active: boolean;
}

export const WEEKDAY_CHOICES: readonly { day: number; short: string }[] = [
  { day: 1, short: 'Pzt' },
  { day: 2, short: 'Sal' },
  { day: 3, short: 'Çar' },
  { day: 4, short: 'Per' },
  { day: 5, short: 'Cum' },
  { day: 6, short: 'Cmt' },
  { day: 7, short: 'Paz' },
];

export const WEEKDAY_PRESETS: readonly { label: string; days: number[] }[] = [
  { label: 'Her gün', days: [1, 2, 3, 4, 5, 6, 7] },
  { label: 'Hafta içi', days: [1, 2, 3, 4, 5] },
  { label: 'Hafta sonu', days: [6, 7] },
];

export function emptyRoutineForm(today: IsoDate, projectId: string | null = null): RoutineForm {
  return {
    title: '',
    note: '',
    projectId,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    startTime: '',
    minutes: MAS_DEFAULT_MINUTES,
    consumesCapacity: defaultConsumesCapacity(projectId),
    capacityTouched: false,
    priority: 0,
    checklist: [],
    startsOn: today,
    endsOn: null,
    active: true,
  };
}

export function formFromRoutine(routine: MasRoutine): RoutineForm {
  return {
    title: routine.title,
    note: routine.note ?? '',
    projectId: routine.projectId,
    weekdays: [...routine.weekdays],
    startTime: routine.startTime ?? '',
    minutes: routine.estimatedMinutes,
    consumesCapacity: routine.consumesCapacity,
    capacityTouched: true,
    priority: routine.priority,
    checklist: routine.checklist,
    startsOn: routine.startsOn,
    endsOn: routine.endsOn,
    active: routine.active,
  };
}

/** A day pressed: on, or off (one day always stays). */
export function toggleWeekday(weekdays: readonly number[], day: number): number[] {
  const next = weekdays.includes(day) ? weekdays.filter((one) => one !== day) : [...weekdays, day];
  return next.length === 0 ? [...weekdays] : [...next].sort((a, b) => a - b);
}

export function withRoutineProject(form: RoutineForm, projectId: string | null): RoutineForm {
  return { ...form, projectId, consumesCapacity: form.capacityTouched ? form.consumesCapacity : defaultConsumesCapacity(projectId) };
}

export function validateRoutineForm(form: RoutineForm): string | null {
  const title = form.title.trim();
  if (!title) return 'Rutine bir ad ver.';
  if (title.length > MAS_TITLE_MAX) return `Ad en çok ${MAS_TITLE_MAX} karakter olabilir.`;
  if (form.weekdays.length === 0) return 'En az bir gün seç.';
  if (form.startTime.trim() && timeOfDay(form.startTime) === null) return 'Saat "07:30" gibi yazılmalı.';
  if (form.endsOn && form.endsOn < form.startsOn) return 'Bitiş, başlangıçtan önce olamaz.';
  return null;
}

export function toNewRoutine(form: RoutineForm, id: string): NewMasRoutine {
  return {
    id,
    projectId: form.projectId,
    title: form.title.trim(),
    note: form.note.trim() || null,
    weekdays: [...form.weekdays].sort((a, b) => a - b),
    startTime: timeOfDay(form.startTime),
    estimatedMinutes: clampMasMinutes(form.minutes),
    consumesCapacity: form.consumesCapacity,
    priority: form.priority,
    checklist: form.checklist.filter((item) => item.text.trim()).map((item) => ({ ...item, text: item.text.trim(), done: false })),
    startsOn: form.startsOn,
    endsOn: form.endsOn,
    active: form.active,
  };
}

export function toRoutineChanges(form: RoutineForm): MasRoutineChanges {
  const { id: _id, ...changes } = toNewRoutine(form, '');
  return changes;
}
