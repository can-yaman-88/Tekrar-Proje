import { z } from 'zod';

export const CourseFormSchema = z.object({
  name: z.string().trim().min(2, 'En az 2 karakter.').max(120, 'Çok uzun.'),
  code: z
    .string()
    .trim()
    .max(20, 'Kod en fazla 20 karakter.')
    .transform((value) => (value === '' ? null : value.replace(/\s+/g, ' '))),
  colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
});

export type CourseFormValues = z.input<typeof CourseFormSchema>;
export type CourseFormOutput = z.output<typeof CourseFormSchema>;

/** The colour the fewest courses have, so two courses rarely look alike. */
export function nextCourseColor(palette: readonly string[], used: readonly string[]): string {
  const counts = new Map(palette.map((color) => [color.toUpperCase(), 0]));
  for (const color of used) {
    const key = color.toUpperCase();
    if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...palette].sort((a, b) => (counts.get(a.toUpperCase()) ?? 0) - (counts.get(b.toUpperCase()) ?? 0))[0] ?? '#3451D1';
}
