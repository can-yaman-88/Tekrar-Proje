import { z } from 'zod';

// ---------------------------------------------------------------------------
// Kartlar: flashcards on the FSRS schedule (public.cards, card_reviews).
//
// The schedule itself is computed by the web app (ts-fsrs) and written with
// record_card_review. What lives here is what both sides agree on: the kinds
// of card, where a card came from, the photo card's hidden parts, and what a
// writer (the assistant) may hand in as a draft.
// ---------------------------------------------------------------------------

/** basic: question / answer. cloze: a sentence with blanks {{c1::…}}. mistake: a mistake-book entry. image: a photo with parts hidden. */
export const CardKindSchema = z.enum(['basic', 'cloze', 'mistake', 'image']);
export type CardKind = z.infer<typeof CardKindSchema>;

export const CardSourceSchema = z.enum(['manual', 'quiz', 'mistake', 'file', 'chat', 'assistant']);
export type CardSource = z.infer<typeof CardSourceSchema>;

/** draft: written by the assistant, waiting for the student's approval. suspended: kept, never asked. */
export const CardStatusSchema = z.enum(['draft', 'active', 'suspended']);
export type CardStatus = z.infer<typeof CardStatusSchema>;

/** FSRS's card states, as ts-fsrs numbers them. */
export const CARD_STATE = { new: 0, learning: 1, review: 2, relearning: 3 } as const;

/** 1 Tekrar · 2 Zor · 3 İyi · 4 Kolay — FSRS's ratings. */
export const CardRatingSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
export type CardRating = z.infer<typeof CardRatingSchema>;

export const CARD_RATING_LABELS: Record<CardRating, string> = { 1: 'Tekrar', 2: 'Zor', 3: 'İyi', 4: 'Kolay' };

/**
 * What an engineering card asks (cards.card_type). null: a plain card — a
 * fact, a definition, or one from before the types.
 *
 *   first_step       a problem, not solved: which method or theorem, and the
 *                    first equation? Behind: the sign that picks the method,
 *                    the first step, why not the tempting alternative.
 *   cloze_boundary   a formula's critical term, or the condition it holds
 *                    under, hidden as {{c1::…}} (kind 'cloze'). Behind: what
 *                    breaks when the condition fails.
 *   sanity_check     a limit or a unit: "t → ∞ iken sistem ne yapar, birimi
 *                    ne?" Behind: the behaviour in a sentence, the unit check.
 *   trap_correction  only from a concrete mistake: the trap set as a small
 *                    question. Behind: the right rule and why.
 *   quiz_variant     a quiz question answered wrong, open-ended, with other
 *                    numbers or direction. Behind: the short solution and the
 *                    new result; the distractor to beware.
 *   situation_action concept/procedure principle: front "Durum: …", back
 *                    "Ne yapılır / nasıl yapılır: … · Olası hata: …" (1–3 lines,
 *                    no long calculation).
 */
export const CardTypeSchema = z.enum([
  'first_step',
  'cloze_boundary',
  'sanity_check',
  'trap_correction',
  'quiz_variant',
  'situation_action',
]);
export type CardType = z.infer<typeof CardTypeSchema>;

/** The badge a card's front wears. */
export const CARD_TYPE_LABELS: Record<CardType, string> = {
  first_step: 'İlk Adım',
  cloze_boundary: 'Sınır Koşulu',
  sanity_check: 'Birim & Uç Durum',
  trap_correction: 'Tuzak',
  quiz_variant: 'Quiz İkizi',
  situation_action: 'Durum → Eylem',
};

/** The kind of card a type is stored as: a boundary card is a cloze, the rest question and answer. */
export const kindOfCardType = (type: CardType): 'basic' | 'cloze' => (type === 'cloze_boundary' ? 'cloze' : 'basic');

export const CARD_KIND_LABELS: Record<CardKind, string> = {
  basic: 'Soru–cevap',
  cloze: 'Boşluk doldurma',
  mistake: 'Hata kartı',
  image: 'Fotoğraflı kart',
};

export const CARD_SOURCE_LABELS: Record<CardSource, string> = {
  manual: 'Elle',
  quiz: 'Mini sınav yanlışı',
  mistake: 'Hata defteri',
  file: 'Dosyadan',
  chat: 'Sohbetten',
  assistant: 'Asistan',
};

/** A hidden part of a photo card, in fractions of the picture's size (0–1). */
export const ImageMaskSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0.005).max(1),
  h: z.number().min(0.005).max(1),
  /** What is under it, when the student typed it ("sol karıncık"). */
  label: z.string().max(200).default(''),
});
export type ImageMask = z.infer<typeof ImageMaskSchema>;

export const ImageMasksSchema = z.array(ImageMaskSchema).min(1).max(50);

/**
 * Cards failed this many times (cards.lapses: a "Tekrar" once a day, not on
 * the day a card is first met) are "inatçı": the session offers to rewrite,
 * split or delete them.
 */
export const LEECH_LAPSES = 3;

/** New cards introduced per day unless the student set otherwise (profiles.card_new_per_day). */
export const DEFAULT_NEW_PER_DAY = 15;

/** Days before an exam when its topics' cards come sooner. */
export const EXAM_BOOST_DAYS = 7;

/** record_card_review's answer. */
export const CardReviewResultSchema = z.object({
  review_id: z.uuid(),
  topic_id: z.uuid().nullable(),
  /** The topic's learned cards kept failing: its review was brought to tomorrow. */
  topic_pulled: z.boolean(),
  mistake_id: z.uuid().nullable(),
  /** A mistake's card known on three different days: the entry may be closed. */
  mistake_ready: z.boolean(),
  /** The card's lapses after this answer, as the server counts them (null: a database from before). */
  lapses: z.number().int().min(0).nullable().default(null),
  /** This answer was a lapse. */
  lapsed: z.boolean().default(false),
});
export type CardReviewResult = z.infer<typeof CardReviewResultSchema>;

// ---------------------------------------------------------------------------
// The assistant's card writer (assistant-chat, generate_cards).
// ---------------------------------------------------------------------------

export const FlashcardDraftSchema = z.object({
  cards: z
    .array(
      z.object({
        topicId: z.string().nullable().describe('Topic handle (K…) the card tests; null only when none fits.'),
        kind: z
          .enum(['basic', 'cloze'])
          .describe('basic: a question and its answer. cloze: one sentence with the key words as {{c1::…}}, {{c2::…}}.'),
        cardType: CardTypeSchema.nullable().describe(
          'first_step, cloze_boundary (kind cloze), sanity_check, trap_correction, quiz_variant or situation_action ' +
            '(front "Durum: …", back "Ne yapılır / nasıl yapılır: … · Olası hata: …") when the card is one of those ' +
            'engineering types; null for a plain fact or definition card.',
        ),
        front: z
          .string()
          .describe(
            'basic: the question, short and answerable from memory. cloze: the whole sentence with its blanks ' +
              'written {{c1::word}} (one card per number). Formulas in LaTeX between $…$.',
          ),
        back: z.string().describe('basic: the answer, one to three lines. cloze: empty.'),
        extra: z.string().nullable().describe('Why, or the trap students fall into — one line; null when nothing to add.'),
      }),
    )
    .describe('The cards, as many as asked; each tests one fact, definition, formula or step.'),
});
export type FlashcardDraft = z.infer<typeof FlashcardDraftSchema>;

/** Cards one request of the assistant may write. */
export const MAX_CARDS_PER_REQUEST = 40;
export const DEFAULT_CARDS_PER_REQUEST = 12;

// ---------------------------------------------------------------------------
// The card-writer function: engineering cards from the mistake book, a bad
// card rewritten or split; and the quiz's twin questions (assistant-chat).
// ---------------------------------------------------------------------------

/** One card as an engineering writer hands it in: tied to its source by handle (H1, Q1, C1). */
export const EngineeringCardsDraftSchema = z.object({
  cards: z
    .array(
      z.object({
        ref: z.string().describe('The handle of the source this card is written from: H1, Q2, C1…'),
        eligible: z
          .boolean()
          .describe('false when the source says nothing concrete to ask (a feeling, a topic name): then front and back are empty.'),
        cardType: CardTypeSchema.describe('One of the six engineering types, as the instructions describe them.'),
        front: z
          .string()
          .describe('The question side, short. Formulas in LaTeX between $…$. cloze_boundary: exactly one blank, {{c1::…}}.'),
        back: z.string().describe('The answer side, in the shape the type asks for; a few short lines.'),
        extra: z
          .string()
          .nullable()
          .describe('One sentence more — quiz_variant: the distractor to beware of; null when there is nothing to add.'),
      }),
    )
    .describe('The cards, in the order of the sources.'),
});
export type EngineeringCardsDraft = z.infer<typeof EngineeringCardsDraftSchema>;

/** Mistake-book entries one call turns into cards. */
export const MAX_MISTAKE_CARDS_PER_CALL = 12;

export const CardRepairModeSchema = z.enum(['rewrite', 'split']);
export type CardRepairMode = z.infer<typeof CardRepairModeSchema>;

export const CardWriterRequestSchema = z.discriminatedUnion('action', [
  z.object({
    /**
     * Mistake-book entries as cards. With ids: those (the student's "Karta
     * çevir"); without: the ones "Otomatik kart" left waiting.
     */
    action: z.literal('mistakes'),
    mistakeIds: z.array(z.uuid()).min(1).max(MAX_MISTAKE_CARDS_PER_CALL).optional(),
  }),
  z.object({
    /** "Bu kart kötü" → "AI ile yeniden yaz" (one card) or "İkiye böl" (two): a preview, nothing saved. */
    action: z.literal('repair'),
    cardId: z.uuid(),
    mode: CardRepairModeSchema,
  }),
]);
export type CardWriterRequest = z.input<typeof CardWriterRequestSchema>;

export const CardWriterMistakesResponseSchema = z.object({
  /** Cards written now. */
  made: z.number().int().min(0),
  /** Entries judged too vague for a card ("integralde zorlandım"): marked, no card. */
  vague: z.number().int().min(0),
  /** Entries that had a card already, or are closed or gone. */
  skipped: z.number().int().min(0),
  /** Entries still waiting after this call (more than one call takes). */
  pendingLeft: z.number().int().min(0),
  note: z.string().nullable(),
});
export type CardWriterMistakesResponse = z.infer<typeof CardWriterMistakesResponseSchema>;

/** A card as a repair proposes it: what replace_card takes. */
export const RepairedCardSchema = z.object({
  cardType: CardTypeSchema,
  kind: z.enum(['basic', 'cloze']),
  front: z.string().min(1).max(4000),
  back: z.string().max(8000),
  extra: z.string().max(1000).nullable(),
});
export type RepairedCard = z.infer<typeof RepairedCardSchema>;

export const CardRepairResponseSchema = z.object({
  cardId: z.uuid(),
  mode: CardRepairModeSchema,
  cards: z.array(RepairedCardSchema).min(1).max(2),
});
export type CardRepairResponse = z.infer<typeof CardRepairResponseSchema>;

/** replace_card's answer: the card kept in place, and a split's second card. */
export const ReplaceCardResultSchema = z.object({
  card_id: z.uuid(),
  added_id: z.uuid().nullable(),
});
export type ReplaceCardResult = z.infer<typeof ReplaceCardResultSchema>;
