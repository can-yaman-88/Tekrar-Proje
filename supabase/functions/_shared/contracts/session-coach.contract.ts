import { z } from 'zod';

// ---------------------------------------------------------------------------
// Kokpit (pre-flight briefing) and Yarış Mühendisi (post-session debrief).
//
// POST /functions/v1/session-coach
//   { action: 'briefing', taskId }        a focus note of at most two sentences
//                                         for the session about to start — only
//                                         when the topic has a history; never a
//                                         status change
//   { action: 'question', taskId, trigger, estimateMinutes, actualMinutes }
//                                         one sharp question that makes the
//                                         student name what slowed them down
//                                         (the model never names it for them),
//                                         and the quick chips to offer
//   { action: 'label', debriefId }        a 2–4 word label for the student's own
//                                         sentence, saved on the note (and on
//                                         its mistake-book entry when that has
//                                         none); the sentence is never touched
//
// The note itself is written by the app through `record_session_debrief`, so
// it is saved offline too; the model only ever adds a label afterwards.
// Everything the model sees carries short handles (T1, K1, H1, N1), never ids.
// ---------------------------------------------------------------------------

/** Why the debrief opened: the estimate was clearly passed, the work was left half done, or both. */
export const DebriefTriggerSchema = z.enum(['overrun', 'unfinished', 'both']);
export type DebriefTrigger = z.infer<typeof DebriefTriggerSchema>;

/**
 * What the student says slowed them down — the quick chips. The first five
 * are about the topic and can become a mistake-book entry; the last two are
 * about the session, and stay a note.
 */
export const DebriefCauseSchema = z.enum([
  'procedure',
  'concept',
  'prerequisite',
  'careless',
  'unfamiliar',
  'distraction',
  'estimate',
]);
export type DebriefCause = z.infer<typeof DebriefCauseSchema>;

export const DEBRIEF_CAUSE_LABEL: Record<DebriefCause, string> = {
  procedure: 'İşlem / formül adımı',
  concept: 'Kavramın mantığı',
  prerequisite: 'Eksik ön bilgi',
  careless: 'Dikkat hatası (işaret, birim)',
  unfamiliar: 'Soru tipi yabancıydı',
  distraction: 'Dikkatim dağıldı',
  estimate: 'İş tahminden büyüktü',
};

/** Causes about the session, not the topic: a note for the evening, never a mistake-book entry. */
export const SESSION_CAUSES: readonly DebriefCause[] = ['distraction', 'estimate'];

/** What happened to a note's sentence in the mistake book. */
export const DebriefBookOutcomeSchema = z.enum([
  /** A new open entry. */
  'added',
  /** The same sentence is already open there: the note points at it. */
  'duplicate',
  /** The topic already has its open entries (MAX_OPEN_MISTAKES_PER_TOPIC): kept as a note. */
  'topic_full',
  /** No sentence, a session cause or a vague sentence: kept as a note. */
  'note_only',
]);
export type DebriefBookOutcome = z.infer<typeof DebriefBookOutcomeSchema>;

export const SessionCoachRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('briefing'),
    /** The task — or the step of a group — the clock is about to run for. */
    taskId: z.uuid(),
  }),
  z.object({
    action: z.literal('question'),
    taskId: z.uuid(),
    trigger: DebriefTriggerSchema,
    estimateMinutes: z.number().int().min(0).max(1440).nullable(),
    actualMinutes: z.number().int().min(0).max(1440),
  }),
  z.object({
    action: z.literal('label'),
    debriefId: z.uuid(),
  }),
]);
export type SessionCoachRequest = z.input<typeof SessionCoachRequestSchema>;

export const SessionBriefingResponseSchema = z.object({
  /** One or two sentences; null when there is no history, or the model gave nothing usable. */
  note: z.string().nullable(),
  /** The mistake-book entries the note is about, for the briefing to mark. */
  focusMistakeIds: z.array(z.uuid()),
  reason: z.enum(['ok', 'no_history', 'unavailable']),
  history: z.object({
    openMistakes: z.number().int().min(0),
    weakReviews: z.number().int().min(0),
    overruns: z.number().int().min(0),
    notes: z.number().int().min(0),
  }),
});
export type SessionBriefingResponse = z.infer<typeof SessionBriefingResponseSchema>;

export const DebriefQuestionResponseSchema = z.object({
  question: z.string(),
  /** The chips to offer, most likely first. */
  chips: z.array(DebriefCauseSchema),
  /** `template` when the model was not asked or did not answer usably. */
  source: z.enum(['model', 'template']),
});
export type DebriefQuestionResponse = z.infer<typeof DebriefQuestionResponseSchema>;

export const DebriefLabelResponseSchema = z.object({
  debriefId: z.uuid(),
  label: z.string().nullable(),
  /** The mistake-book entry got the label as its concept (it had none). */
  mistakeLabelled: z.boolean(),
});
export type DebriefLabelResponse = z.infer<typeof DebriefLabelResponseSchema>;

/** What `record_session_debrief` answers. */
export const RecordDebriefResultSchema = z.object({
  debrief_id: z.uuid(),
  mistake_id: z.uuid().nullable(),
  book: DebriefBookOutcomeSchema,
  /** Open entries of the topic after the write. */
  open_count: z.number().int().min(0),
});
export type RecordDebriefResult = z.infer<typeof RecordDebriefResultSchema>;

// ---------------------------------------------------------------------------
// LLM drafts. Plain strings and enums only — the sentence limits are enforced
// in code after the answer comes back, not by the schema.
// ---------------------------------------------------------------------------
export const CoachBriefingDraftSchema = z.object({
  note: z
    .string()
    .describe(
      'At most TWO short Turkish sentences to the student (sen): what to watch for in THIS session, ' +
        'from their own past mistakes and this step type. Concrete and tactical; no greeting, no praise, no handles.',
    ),
  mistakeIds: z
    .array(z.string())
    .describe('Handles (H…) of the OPEN MISTAKES the note is about; empty when it is about none of them.'),
});
export type CoachBriefingDraft = z.infer<typeof CoachBriefingDraftSchema>;

export const CoachQuestionDraftSchema = z.object({
  question: z
    .string()
    .describe(
      'ONE Turkish question (one sentence, under 200 characters) that makes the student name what slowed them ' +
        'down in this step, offering two or three possibilities to choose from — never stating the cause yourself. ' +
        'End by asking for one sentence.',
    ),
  chips: z
    .array(DebriefCauseSchema)
    .describe('Three to five causes to offer as quick chips, the most likely for this step type first.'),
});
export type CoachQuestionDraft = z.infer<typeof CoachQuestionDraftSchema>;

export const CoachLabelDraftSchema = z.object({
  label: z
    .string()
    .describe('A 2–4 word Turkish label to group the note by ("Carnot verim işareti", "Birim dönüşümü"). Never a sentence.'),
});
export type CoachLabelDraft = z.infer<typeof CoachLabelDraftSchema>;
