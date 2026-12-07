import { ScheduleBlockKindSchema } from '@contracts/assistant.contract';
import { z } from 'zod';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SessionFormSchema = z
  .object({
    courseId: z
      .string()
      .trim()
      .refine((value) => value === '' || UUID_PATTERN.test(value), 'Geçersiz ders seçimi.')
      .transform((value) => (value === '' ? null : value)),
    title: z
      .string()
      .trim()
      .max(120, 'Başlık çok uzun.')
      .optional()
      .default('')
      .transform((value) => (value === '' ? null : value)),
    kind: ScheduleBlockKindSchema.optional(),
    weekday: z.coerce.number().int().min(1).max(7),
    startTime: z.string().regex(TIME_PATTERN, 'Saat SS:DD biçiminde olmalı.'),
    endTime: z.string().regex(TIME_PATTERN, 'Saat SS:DD biçiminde olmalı.'),
    isLab: z.boolean().optional().default(false),
    attend: z.boolean().optional().default(true),
    location: z
      .string()
      .trim()
      .max(80, 'Çok uzun.')
      .transform((value) => (value === '' ? null : value)),
    validFrom: z
      .string()
      .trim()
      .optional()
      .default('')
      .refine((value) => value === '' || DATE_PATTERN.test(value), 'Tarih YYYY-AA-GG biçiminde olmalı.')
      .transform((value) => (value === '' ? null : value)),
    validUntil: z
      .string()
      .trim()
      .optional()
      .default('')
      .refine((value) => value === '' || DATE_PATTERN.test(value), 'Tarih YYYY-AA-GG biçiminde olmalı.')
      .transform((value) => (value === '' ? null : value)),
  })
  .refine((values) => Boolean(values.courseId || values.title), {
    path: ['title'],
    message: 'Ders seçmezsen blok başlığı (örn. Antrenman, İş) zorunludur.',
  })
  .refine((values) => values.endTime > values.startTime, {
    path: ['endTime'],
    message: 'Bitiş saati başlangıçtan sonra olmalı.',
  })
  .refine((values) => !values.validFrom || !values.validUntil || values.validUntil >= values.validFrom, {
    path: ['validUntil'],
    message: 'Bitiş tarihi başlangıç tarihinden önce olamaz.',
  })
  .transform((values) => {
    const kind = values.kind ?? (values.isLab ? 'lab' : 'lecture');
    return {
      ...values,
      kind,
      isLab: kind === 'lab',
    };
  });

export type SessionFormValues = z.input<typeof SessionFormSchema>;
export type SessionFormOutput = z.output<typeof SessionFormSchema>;
