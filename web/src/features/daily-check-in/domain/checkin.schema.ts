import { z } from 'zod';

export const CHECKIN_MAX_LENGTH = 4000;

export const CheckinFormSchema = z.object({
  report: z
    .string()
    .trim()
    .min(10, 'Biraz daha anlat — en az bir cümle.')
    .max(CHECKIN_MAX_LENGTH, `En fazla ${CHECKIN_MAX_LENGTH} karakter.`),
});

export type CheckinFormValues = z.infer<typeof CheckinFormSchema>;
