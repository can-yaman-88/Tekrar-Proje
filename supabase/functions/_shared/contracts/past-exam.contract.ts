import { z } from 'zod';

// ---------------------------------------------------------------------------
// Sınav analizi: past exam papers split into questions.
//
// POST /functions/v1/past-exam
//   { action: 'analyze', attachmentId }  the paper read (its text layer, or a
//                                        vision model's transcript, kept) and
//                                        split into numbered questions, each
//                                        tied to a topic of its course.
//
// The result lands in past_exam_papers / past_exam_questions; the web app
// reads them there. Nothing here feeds a planner.
// ---------------------------------------------------------------------------

export const PastExamKindSchema = z.enum(['midterm', 'final', 'quiz', 'makeup', 'other']);
export type PastExamKind = z.infer<typeof PastExamKindSchema>;

export const PAST_EXAM_KIND_LABELS: Record<PastExamKind, string> = {
  midterm: 'Vize',
  final: 'Final',
  quiz: 'Kısa sınav',
  makeup: 'Bütünleme',
  other: 'Diğer',
};

export const PastQuestionKindSchema = z.enum(['multiple_choice', 'open', 'calculation', 'proof', 'short_answer', 'other']);
export type PastQuestionKind = z.infer<typeof PastQuestionKindSchema>;

export const PAST_QUESTION_KIND_LABELS: Record<PastQuestionKind, string> = {
  multiple_choice: 'Çoktan seçmeli',
  open: 'Açık uçlu',
  calculation: 'Hesap',
  proof: 'İspat / türetme',
  short_answer: 'Kısa cevap',
  other: 'Diğer',
};

export const PastExamStatusSchema = z.enum(['pending', 'running', 'done', 'failed']);
export type PastExamStatus = z.infer<typeof PastExamStatusSchema>;

export const PastExamRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('analyze'),
    attachmentId: z.uuid(),
  }),
]);
export type PastExamRequest = z.input<typeof PastExamRequestSchema>;

export const PastExamAnalyzeResponseSchema = z.object({
  attachmentId: z.uuid(),
  status: PastExamStatusSchema,
  questionCount: z.number().int().min(0),
  /** How the paper was read: its own text, or a vision model's transcript. */
  method: z.enum(['text', 'ocr']).nullable(),
  pages: z.number().int().min(0).nullable(),
  /** Something the student should know, in Turkish ("ilk 32 sayfa tarandı"). */
  note: z.string().nullable(),
});
export type PastExamAnalyzeResponse = z.infer<typeof PastExamAnalyzeResponseSchema>;

/** Questions one paper keeps at most. */
export const MAX_PAST_QUESTIONS = 80;

// ---------------------------------------------------------------------------
// LLM: the paper split into its questions.
// ---------------------------------------------------------------------------
export const PastExamDraftSchema = z.object({
  label: z
    .string()
    .nullable()
    .describe('A short name for the paper as its header says it ("2023 Güz Vize 1", "MATH 212 Final 2022"); null when nothing says.'),
  examKind: PastExamKindSchema.nullable().describe('midterm (vize, ara sınav), final, quiz (kısa sınav), makeup (bütünleme); null when unknown.'),
  year: z.number().int().nullable().describe('The year the exam was given, when the paper says it; else null.'),
  questions: z
    .array(
      z.object({
        number: z
          .string()
          .describe('The question\'s own number as printed: "1", "2", "3a", "3b". A question with parts is one entry per part only when the parts are separate problems.'),
        body: z
          .string()
          .describe(
            'The question\'s whole text, word for word, in Markdown: its data, figure descriptions in [brackets], ' +
              'options for multiple choice as "A) …" lines. Formulas in LaTeX between $…$.',
          ),
        points: z.number().nullable().describe('Points printed next to it; null when none.'),
        kind: PastQuestionKindSchema.describe(
          'multiple_choice: options to pick from. calculation: a numeric problem. proof: prove or derive. ' +
            'short_answer: a definition or a one-line answer. open: an explanation. other.',
        ),
        topicId: z
          .string()
          .nullable()
          .describe('The topic handle (K…) from TOPICS this question tests most; null when no listed topic fits.'),
        concepts: z
          .array(z.string())
          .describe('One to four short Turkish names of what it tests ("Gauss yüzeyi seçimi", "Laplace dönüşümü tablosu").'),
        page: z.number().int().nullable().describe('The page it starts on ([Sayfa N] markers); null when unknown.'),
      }),
    )
    .describe('Every question of the paper, in the order printed. Instructions, cover text and the answer key are not questions.'),
});
export type PastExamDraft = z.infer<typeof PastExamDraftSchema>;
