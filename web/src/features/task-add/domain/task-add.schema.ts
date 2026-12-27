import type { TaskGroup } from '@entities/task';
import { z } from 'zod';

const GROUPS = ['homework', 'concepts', 'quiz', 'feynman'] as const satisfies readonly TaskGroup[];

export const TaskAddSchema = z.object({
  title: z.string().trim().min(2, 'En az 2 karakter.').max(200, 'Çok uzun.'),
  courseId: z.string().min(1, 'Bir ders seç.'),
  /** Empty: the work is about the course as a whole. */
  topicId: z.string(),
  group: z.enum(GROUPS),
  dueDate: z.iso.date('Bir gün seç.'),
  minutes: z
    .string()
    .trim()
    .refine((value) => value === '' || (/^\d{1,3}$/.test(value) && Number(value) >= 5 && Number(value) <= 600), 'Süre 5 ile 600 dakika arasında olmalı.')
    .transform((value) => (value === '' ? null : Number(value))),
});

export type TaskAddValues = z.input<typeof TaskAddSchema>;
export type TaskAddOutput = z.output<typeof TaskAddSchema>;

/** Days ahead a new task starts on, before the student touches the date: homework is due later, study is for today. */
export const defaultDaysAhead = (group: TaskGroup): number => (group === 'homework' ? 7 : 0);
export const defaultMinutes = (group: TaskGroup): string => (group === 'homework' ? '60' : '30');
