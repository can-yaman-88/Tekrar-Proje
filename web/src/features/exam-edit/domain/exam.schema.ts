import { z } from 'zod';

/** An optional syllabus week: empty, or 1–99. */
const week = z
  .string()
  .trim()
  .refine((value) => value === '' || (/^\d{1,2}$/.test(value) && Number(value) >= 1), 'Hafta 1 ile 99 arasında olmalı.');

export const ExamFormSchema = z
  .object({
    kind: z.enum(['midterm', 'final', 'quiz', 'lab_exam', 'other']),
    title: z.string().trim().min(2, 'En az 2 karakter.').max(120, 'Çok uzun.'),
    examDate: z.iso.date('Tarih YYYY-AA-GG biçiminde olmalı.'),
    /** The weeks it covers; an open end runs to the course's first or last week. */
    fromWeek: week,
    untilWeek: week,
  })
  .refine(
    (values) => values.fromWeek === '' || values.untilWeek === '' || Number(values.untilWeek) >= Number(values.fromWeek),
    { message: 'Son hafta ilk haftadan önce olamaz.', path: ['untilWeek'] },
  )
  .transform(({ fromWeek, untilWeek, ...rest }) => ({
    ...rest,
    fromWeek: fromWeek === '' ? null : Number(fromWeek),
    untilWeek: untilWeek === '' ? null : Number(untilWeek),
  }));

export type ExamFormValues = z.input<typeof ExamFormSchema>;
export type ExamFormOutput = z.output<typeof ExamFormSchema>;
