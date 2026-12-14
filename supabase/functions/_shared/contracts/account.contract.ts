import { z } from 'zod';

/**
 * Closing the account. The student types their e-mail address again, so a
 * stray click or someone else at an open laptop cannot do it.
 */
export const DeleteAccountRequestSchema = z.object({
  confirmEmail: z.string().trim().min(3).max(320),
});
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequestSchema>;

export const DeleteAccountResponseSchema = z.object({
  deleted: z.literal(true),
  /** How many stored files were removed along with the account. */
  files: z.number().int().nonnegative(),
});
export type DeleteAccountResponse = z.infer<typeof DeleteAccountResponseSchema>;
