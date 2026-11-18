import { z } from 'zod';

// ---------------------------------------------------------------------------
// Not merkezi's Feynman check: a note read block by block like a careful
// teacher would — what is wrong, what is missing, what would confuse a
// beginner — with the smallest rewrite of each block the student can accept.
//
// POST /functions/v1/note-coach
//   { action: 'review', noteId, focus? }   remarks on blocks B1, B2… of the
//                                          note (shared/domain/note-blocks.ts)
//
// The model never writes the note: the app shows each suggestion as a change
// (diff) in the note, and the ones the student accepts are written through
// `write_note_body(…, 'assistant')`, which keeps a version first. A block the
// student changed meanwhile is not touched (its text no longer matches).
// ---------------------------------------------------------------------------

export const NoteReviewVerdictSchema = z.enum(['wrong', 'missing', 'unclear']);
export type NoteReviewVerdict = z.infer<typeof NoteReviewVerdictSchema>;

export const NOTE_REVIEW_VERDICT_LABEL: Record<NoteReviewVerdict, string> = {
  wrong: 'Yanlış',
  missing: 'Eksik',
  unclear: 'Belirsiz',
};

export const NoteCoachRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('review'),
    noteId: z.uuid(),
    /** What the student wants looked at most ("formüller", "tanımlar"); null for everything. */
    focus: z.string().trim().max(300).nullable().default(null),
  }),
]);
export type NoteCoachRequest = z.infer<typeof NoteCoachRequestSchema>;

/** What the model answers: remarks on the note's blocks, by their handles. */
export const NoteReviewDraftSchema = z.object({
  summary: z.string().describe('One or two Turkish sentences: how the note stands overall, as a teacher would say it.'),
  items: z
    .array(
      z.object({
        blockId: z.string().describe('The block the remark is about (B3). For missing: the block after which the missing part belongs.'),
        verdict: NoteReviewVerdictSchema.describe(
          'wrong: a false statement, formula, unit or sign. missing: an important step, condition or definition the topic needs right after this block. ' +
            'unclear: correct, but a beginner would misread it (a symbol never defined, a leap in the reasoning).',
        ),
        comment: z.string().describe('Why, in one or two Turkish sentences, addressed to the student ("Burada…").'),
        suggestion: z
          .string()
          .nullable()
          .describe(
            'wrong/unclear: the WHOLE block rewritten with the smallest change, in the note\'s own language and voice, its Markdown and LaTeX kept and every [[…]] kept exactly as written. ' +
              'missing: only the new text to add after the block. null when you cannot propose wording.',
          ),
      }),
    )
    .describe('At most 8 remarks, the most important first. Empty when the note is right and clear. Never style, spelling or formatting alone.'),
});
export type NoteReviewDraft = z.infer<typeof NoteReviewDraftSchema>;

export const NoteReviewItemSchema = z.object({
  /** Unique within the review: "r1", "r2"… */
  id: z.string().min(1).max(20),
  verdict: NoteReviewVerdictSchema,
  comment: z.string().max(1000),
  /** The block as the note had it when it was read. */
  block: z.object({ index: z.number().int().min(0), text: z.string().max(20_000) }),
  /** The block rewritten (wrong/unclear), or the text to add after it (missing); null when none was proposed. */
  suggestion: z.string().max(20_000).nullable(),
});
export type NoteReviewItem = z.infer<typeof NoteReviewItemSchema>;

export const NoteReviewResponseSchema = z.object({
  noteId: z.uuid(),
  /** ok: read; empty: nothing to read; unavailable: no model answer (no key, allowance used up, model failed). */
  reason: z.enum(['ok', 'empty', 'unavailable']),
  summary: z.string().max(1000).nullable(),
  items: z.array(NoteReviewItemSchema).max(8),
  /** Blocks the note had; how many of them the model read (a very long note is read from the top). */
  blocks: z.number().int().min(0),
  blocksRead: z.number().int().min(0),
  model: z.string().max(200).nullable(),
  /** Why it is unavailable, in Turkish, for the student. */
  message: z.string().max(400).nullable().default(null),
});
export type NoteReviewResponse = z.infer<typeof NoteReviewResponseSchema>;
