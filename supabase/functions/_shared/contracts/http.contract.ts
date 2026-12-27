// Error envelope returned by every Edge Function.
import { z } from 'zod';

export const ApiErrorCodeSchema = z.enum([
  'bad_request',
  'unauthorized',
  'not_found',
  'conflict',
  'method_not_allowed',
  'llm_unavailable',
  'llm_invalid_output',
  'rate_limited',
  'internal',
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

/** What the student can do about it, when the code alone does not say. */
export const ApiErrorReasonSchema = z.enum(['missing_key']);
export type ApiErrorReason = z.infer<typeof ApiErrorReasonSchema>;

export const ApiErrorResponseSchema = z.object({
  error: z.object({
    code: ApiErrorCodeSchema,
    message: z.string(),
    requestId: z.string(),
    /** missing_key: the account has no AI key; the site offers to add one on the spot. */
    reason: ApiErrorReasonSchema.optional().catch(undefined),
  }),
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;
