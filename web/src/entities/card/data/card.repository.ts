import {
  CardKindSchema,
  type CardRating,
  type CardRepairMode,
  type CardRepairResponse,
  CardRepairResponseSchema,
  type CardReviewResult,
  CardReviewResultSchema,
  CardSourceSchema,
  CardStatusSchema,
  type CardType,
  CardTypeSchema,
  type CardWriterMistakesResponse,
  CardWriterMistakesResponseSchema,
  type ImageMask,
  type RepairedCard,
  type ReplaceCardResult,
  ReplaceCardResultSchema,
} from '@contracts/cards.contract';
import { ApiErrorResponseSchema } from '@contracts/http.contract';
import type { FinishedTask } from '@domain/card-day';
import type { IsoDate } from '@contracts/enums.contract';
import { clozeNumbers } from '@domain/cloze';
import { BaseRepository } from '@shared/api/repository';
import { invokeEdgeFunction } from '@shared/api/supabase';
import type { Json, TablesInsert } from '@shared/api/supabase';
import { addDays } from '@shared/lib/date';
import { AppError } from '@shared/lib/errors';
import { z } from 'zod';
import { asState, type Card, cardQuestion, type CardReview, type CardSchedule, parseMasks } from '../domain/card';
import type { ExamBoost } from '../domain/queue';

const BUCKET = 'attachments';
const PAGE = 1000;
const MAX_PAGES = 20;
const SIGNED_URL_SECONDS = 60 * 60;
export const MAX_CARD_IMAGE_BYTES = 10 * 1024 * 1024;
export const CARD_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const CARD_SELECT =
  'id, topic_id, course_id, kind, card_type, front, back, extra, student_note, cloze_index, group_id, image_path, image_masks, mask_index, source, mistake_id, attachment_id, message_id, status, state, due, stability, difficulty, elapsed_days, scheduled_days, learning_steps, reps, lapses, last_review, created_at, topic:topics!cards_topic_fk(title, week_number), course:courses!cards_course_fk(name, code)';

/** A model writing cards takes a while; the server answers before the gateway gives up. */
const WRITER_TIMEOUT_MS = 150_000;
const MistakesResultSchema = z.union([CardWriterMistakesResponseSchema, ApiErrorResponseSchema]);
const RepairResultSchema = z.union([CardRepairResponseSchema, ApiErrorResponseSchema]);

/** The error a kept-alive answer carries in its body, as the app's own. */
function writerError(error: { code: string; message: string; requestId: string }): AppError {
  const kind = error.code === 'rate_limited' ? 'rate_limited' : error.code === 'not_found' ? 'not_found' : error.code === 'bad_request' ? 'validation' : 'server';
  return new AppError(kind, error.message, { requestId: error.requestId });
}

interface CardRow {
  id: string;
  topic_id: string | null;
  course_id: string | null;
  kind: string;
  card_type: string | null;
  front: string;
  back: string;
  extra: string | null;
  student_note: string | null;
  cloze_index: number | null;
  group_id: string | null;
  image_path: string | null;
  image_masks: unknown;
  mask_index: number | null;
  source: string;
  mistake_id: string | null;
  attachment_id: string | null;
  message_id: string | null;
  status: string;
  state: number;
  due: string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  last_review: string | null;
  created_at: string;
  topic: { title: string; week_number: number | null } | null;
  course: { name: string; code: string | null } | null;
}

const toCard = (row: CardRow): Card => ({
  id: row.id,
  topicId: row.topic_id,
  courseId: row.course_id,
  kind: CardKindSchema.safeParse(row.kind).data ?? 'basic',
  cardType: CardTypeSchema.safeParse(row.card_type).data ?? null,
  studentNote: row.student_note,
  front: row.front,
  back: row.back,
  extra: row.extra,
  clozeIndex: row.cloze_index,
  groupId: row.group_id,
  imagePath: row.image_path,
  imageMasks: parseMasks(row.image_masks),
  maskIndex: row.mask_index,
  source: CardSourceSchema.safeParse(row.source).data ?? 'manual',
  mistakeId: row.mistake_id,
  attachmentId: row.attachment_id,
  messageId: row.message_id,
  status: CardStatusSchema.safeParse(row.status).data ?? 'active',
  schedule: {
    state: asState(row.state),
    due: row.due,
    stability: Number(row.stability),
    difficulty: Number(row.difficulty),
    elapsedDays: row.elapsed_days,
    scheduledDays: row.scheduled_days,
    learningSteps: row.learning_steps,
    reps: row.reps,
    lapses: row.lapses,
    lastReview: row.last_review,
  },
  createdAt: row.created_at,
  topicTitle: row.topic?.title ?? null,
  topicWeek: row.topic?.week_number ?? null,
  courseLabel: row.course ? (row.course.code ?? row.course.name) : null,
});

/** What a new card (or a note of several) is made of. */
export type NewCard =
  | { kind: 'basic'; topicId: string | null; front: string; back: string; extra: string | null; cardType?: CardType | null }
  | { kind: 'cloze'; topicId: string | null; text: string; extra: string | null; cardType?: 'cloze_boundary' | null }
  | { kind: 'image'; topicId: string | null; title: string; imagePath: string; masks: ImageMask[]; extra: string | null };

export interface CardEdit {
  topicId: string | null;
  front: string;
  back: string;
  extra: string | null;
  /** Left as it is when not given. */
  cardType?: CardType | null;
}

/** A topic a card can sit on, with its course: the pickers' list. */
export interface CardTopicOption {
  id: string;
  title: string;
  courseId: string;
  courseLabel: string;
  weekNumber: number | null;
  position: number;
}

/** The cards made from one note: a cloze text's blanks, a photo's hidden parts. */
export const groupKeyOf = (card: Pick<Card, 'id' | 'groupId'>): string => card.groupId ?? card.id;

class CardRepository extends BaseRepository {
  /** Every card, page by page: a term's worth is a few thousand at most. */
  async listAll(): Promise<Card[]> {
    const cards: Card[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const rows = await this.execute(
        'cards.list',
        this.db
          .from('cards')
          .select(CARD_SELECT)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(page * PAGE, (page + 1) * PAGE - 1),
      );
      cards.push(...rows.map(toCard));
      if (rows.length < PAGE) break;
    }
    return cards;
  }

  /** Answers since a day: the statistics and the day's allowance of new cards. */
  async reviewsSince(from: IsoDate): Promise<CardReview[]> {
    const reviews: CardReview[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const rows = await this.execute(
        'card_reviews.since',
        this.db
          .from('card_reviews')
          .select('id, card_id, topic_id, rating, reviewed_on, reviewed_at, duration_ms, state_before')
          .gte('reviewed_on', from)
          .order('reviewed_at', { ascending: true })
          .order('id', { ascending: true })
          .range(page * PAGE, (page + 1) * PAGE - 1),
      );
      reviews.push(
        ...rows.map(
          (row): CardReview => ({
            cardId: row.card_id,
            topicId: row.topic_id,
            rating: (row.rating >= 1 && row.rating <= 4 ? row.rating : 1) as CardRating,
            reviewedOn: row.reviewed_on,
            reviewedAt: row.reviewed_at,
            durationMs: row.duration_ms,
            stateBefore: asState(row.state_before),
          }),
        ),
      );
      if (rows.length < PAGE) break;
    }
    return reviews;
  }

  /** One answer, with the schedule the app computed; refused when the card changed meanwhile. */
  async record(input: {
    cardId: string;
    rating: CardRating;
    reviewedOn: IsoDate;
    after: CardSchedule;
    durationMs: number | null;
    expectedReps: number;
  }): Promise<CardReviewResult> {
    const { after } = input;
    const data = await this.execute(
      'cards.record',
      this.db.rpc('record_card_review', {
        p_card_id: input.cardId,
        p_rating: input.rating,
        p_reviewed_on: input.reviewedOn,
        p_after: {
          state: after.state,
          due: after.due,
          stability: after.stability,
          difficulty: after.difficulty,
          elapsed_days: after.elapsedDays,
          scheduled_days: after.scheduledDays,
          learning_steps: after.learningSteps,
          reps: after.reps,
          lapses: after.lapses,
          last_review: after.lastReview,
        },
        ...(input.durationMs === null ? {} : { p_duration_ms: Math.round(input.durationMs) }),
        p_expected_reps: input.expectedReps,
      }),
    );
    const parsed = CardReviewResultSchema.safeParse(data);
    if (!parsed.success) throw new AppError('server', 'Sunucudan beklenmeyen yanıt geldi.', { cause: parsed.error });
    return parsed.data;
  }

  async undo(reviewId: string): Promise<void> {
    await this.execute('cards.undo', this.db.rpc('undo_card_review', { p_review_id: reviewId }));
  }

  async reset(ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    return this.execute('cards.reset', this.db.rpc('reset_cards', { p_card_ids: [...ids] }));
  }

  /** A new card — or a note's cards: one per blank of a cloze text, one per hidden part of a photo. */
  async create(input: NewCard): Promise<number> {
    const userId = await this.requireUserId();
    const base = { user_id: userId, topic_id: input.topicId, extra: input.extra?.trim() || null };
    let rows: TablesInsert<'cards'>[];
    if (input.kind === 'basic') {
      rows = [{ ...base, kind: 'basic', card_type: input.cardType === 'cloze_boundary' ? null : (input.cardType ?? null), front: input.front, back: input.back }];
    } else if (input.kind === 'cloze') {
      const numbers = clozeNumbers(input.text);
      if (numbers.length === 0) throw new AppError('validation', 'Boşluk doldurma için en az bir {{c1::…}} gerekli.');
      const groupId = numbers.length > 1 ? crypto.randomUUID() : null;
      rows = numbers.map((index) => ({
        ...base,
        kind: 'cloze',
        card_type: input.cardType ?? null,
        front: input.text,
        back: '',
        cloze_index: index,
        group_id: groupId,
      }));
    } else {
      if (input.masks.length === 0) throw new AppError('validation', 'Fotoğrafta en az bir yeri kapat.');
      const groupId = crypto.randomUUID();
      rows = input.masks.map((_mask, index) => ({
        ...base,
        kind: 'image',
        front: input.title.trim(),
        back: '',
        image_path: input.imagePath,
        image_masks: input.masks.map((mask) => ({ ...mask })),
        mask_index: index,
        group_id: groupId,
      }));
    }
    const created = await this.execute('cards.create', this.db.from('cards').insert(rows).select('id'));
    return created.length;
  }

  /** A basic or mistake card's words and topic. */
  async update(id: string, edit: CardEdit): Promise<void> {
    await this.execute(
      'cards.update',
      this.db
        .from('cards')
        .update({
          topic_id: edit.topicId,
          front: edit.front.trim(),
          back: edit.back.trim(),
          extra: edit.extra?.trim() || null,
          ...(edit.cardType !== undefined ? { card_type: edit.cardType } : {}),
        })
        .eq('id', id)
        .select('id'),
    );
  }

  /**
   * A cloze text changed: every card of the note takes the new text, a blank
   * that is gone takes its card with it, and a new blank gets a new card —
   * the ones that stay keep their schedule.
   */
  async saveCloze(
    siblings: readonly Pick<Card, 'id' | 'groupId' | 'clozeIndex'>[],
    text: string,
    topicId: string | null,
    extra: string | null,
    cardType?: 'cloze_boundary' | null,
  ): Promise<void> {
    const typed = cardType === undefined ? {} : { card_type: cardType };
    const numbers = clozeNumbers(text);
    if (numbers.length === 0) throw new AppError('validation', 'Boşluk doldurma için en az bir {{c1::…}} gerekli.');
    const [first] = siblings;
    if (!first) return;
    const groupKey = groupKeyOf(first);
    const keep = siblings.filter((card) => card.clozeIndex !== null && numbers.includes(card.clozeIndex));
    const drop = siblings.filter((card) => !keep.includes(card));
    const missing = numbers.filter((index) => !siblings.some((card) => card.clozeIndex === index));
    if (keep.length > 0) {
      await this.execute(
        'cards.saveCloze.update',
        this.db
          .from('cards')
          .update({ front: text, topic_id: topicId, extra: extra?.trim() || null, ...typed })
          .in('id', keep.map((card) => card.id))
          .select('id'),
      );
    }
    if (drop.length > 0) await this.execute('cards.saveCloze.drop', this.db.from('cards').delete().in('id', drop.map((card) => card.id)));
    if (missing.length > 0) {
      const userId = await this.requireUserId();
      await this.execute(
        'cards.saveCloze.add',
        this.db
          .from('cards')
          .insert(
            missing.map((index) => ({
              user_id: userId,
              topic_id: topicId,
              kind: 'cloze',
              front: text,
              back: '',
              extra: extra?.trim() || null,
              ...typed,
              cloze_index: index,
              // The note's first card names the group when it had none: no column needs to change.
              group_id: groupKey,
            })),
          )
          .select('id'),
      );
    }
  }

  /** A photo note's words, topic and part names (the parts themselves stay). */
  async savePhoto(ids: readonly string[], title: string, masks: readonly ImageMask[], topicId: string | null, extra: string | null): Promise<void> {
    await this.execute(
      'cards.savePhoto',
      this.db
        .from('cards')
        .update({ front: title.trim(), image_masks: masks.map((mask) => ({ ...mask })), topic_id: topicId, extra: extra?.trim() || null })
        .in('id', [...ids])
        .select('id'),
    );
  }

  async setStatus(ids: readonly string[], status: 'active' | 'suspended'): Promise<void> {
    if (ids.length === 0) return;
    await this.execute('cards.setStatus', this.db.from('cards').update({ status }).in('id', [...ids]).select('id'));
  }

  /** Cards go; a photo no card shows any more goes from storage with them. */
  async remove(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const photos = await this.execute(
      'cards.remove.photos',
      this.db.from('cards').select('image_path').in('id', [...ids]).not('image_path', 'is', null),
    );
    await this.execute('cards.remove', this.db.from('cards').delete().in('id', [...ids]));
    const paths = [...new Set(photos.flatMap((row) => (row.image_path ? [row.image_path] : [])))];
    if (paths.length === 0) return;
    const still = await this.execute('cards.remove.still', this.db.from('cards').select('image_path').in('image_path', paths));
    const orphans = paths.filter((path) => !still.some((row) => row.image_path === path));
    if (orphans.length > 0) await this.db.storage.from(BUCKET).remove(orphans);
  }

  /** Every card the mistake book made, in one go (the entries stay). How many went. */
  async removeFromMistakes(): Promise<number> {
    const rows = await this.execute('cards.removeFromMistakes', this.db.from('cards').delete().eq('source', 'mistake').select('id'));
    return rows.length;
  }

  /** Cards named by id, as the assistant's chips name them. */
  async cardRefs(ids: readonly string[]): Promise<{ id: string; label: string; detail: string }[]> {
    if (ids.length === 0) return [];
    const rows = await this.execute('cards.refs', this.db.from('cards').select(CARD_SELECT).in('id', [...ids]));
    return rows.map((row) => {
      const card = toCard(row);
      const question = cardQuestion(card).replace(/\s+/g, ' ').trim();
      return {
        id: card.id,
        label: question.length > 80 ? `${question.slice(0, 79)}…` : question,
        detail: card.topicTitle ?? 'kart',
      };
    });
  }

  /**
   * Tasks finished today, as the rest rule reads them: a topic whose Feynman
   * page or quiz went very well rests from its cards until tomorrow.
   */
  async finishedToday(today: IsoDate): Promise<FinishedTask[]> {
    const from = new Date(`${today}T00:00:00`).toISOString();
    const rows = await this.execute(
      'cards.finishedToday',
      this.db
        .from('tasks')
        .select('topic_id, type, completed_count, correct_count, confidence_level')
        .eq('status', 'completed')
        .gte('completed_at', from)
        .limit(500),
    );
    return rows.map((row) => ({
      topicId: row.topic_id,
      type: row.type,
      completedCount: row.completed_count,
      correctCount: row.correct_count,
      confidence: row.confidence_level,
    }));
  }

  /** "Bu kart kötü": the card rewritten (one) or split (two) by the student's model — a preview, nothing saved. */
  async repair(cardId: string, mode: CardRepairMode): Promise<CardRepairResponse> {
    const result = await invokeEdgeFunction('card-writer', { action: 'repair', cardId, mode }, RepairResultSchema, undefined, WRITER_TIMEOUT_MS);
    if ('error' in result) throw writerError(result.error);
    return result;
  }

  /** The preview, saved: the card takes the first in place (same id, fresh schedule), a split's second is added. */
  async replace(cardId: string, cards: readonly RepairedCard[]): Promise<ReplaceCardResult> {
    const data = await this.execute(
      'cards.replace',
      this.db.rpc('replace_card', {
        p_card_id: cardId,
        p_cards: cards.map((card) => ({ card_type: card.cardType, front: card.front, back: card.back, extra: card.extra })) as unknown as Json,
      }),
    );
    const parsed = ReplaceCardResultSchema.safeParse(data);
    if (!parsed.success) throw new AppError('server', 'Sunucudan beklenmeyen yanıt geldi.', { cause: parsed.error });
    return parsed.data;
  }

  /** Mistake-book entries as cards: the ones named, or what "Otomatik kart" left waiting. */
  async writeMistakeCards(mistakeIds?: readonly string[]): Promise<CardWriterMistakesResponse> {
    const result = await invokeEdgeFunction(
      'card-writer',
      { action: 'mistakes', ...(mistakeIds ? { mistakeIds: [...mistakeIds] } : {}) },
      MistakesResultSchema,
      undefined,
      WRITER_TIMEOUT_MS,
    );
    if ('error' in result) throw writerError(result.error);
    return result;
  }

  /** Entries waiting for the card writer; 0 on a database from before it. */
  async pendingMistakeCards(): Promise<number> {
    const { count, error } = await this.db
      .from('topic_mistakes')
      .select('id', { count: 'exact', head: true })
      .not('card_pending_since', 'is', null);
    if (error) return 0;
    return count ?? 0;
  }

  /** A photo for a photo card, in the student's own folder (counted against their space). */
  async uploadImage(file: File): Promise<string> {
    if (!(CARD_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      throw new AppError('validation', 'Fotoğraflı kart için JPG, PNG ya da WEBP seç.');
    }
    if (file.size > MAX_CARD_IMAGE_BYTES) throw new AppError('validation', 'Fotoğraf en fazla 10 MB olabilir.');
    const userId = await this.requireUserId();
    const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${userId}/cards/${crypto.randomUUID()}.${extension}`;
    const { error } = await this.db.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (error) {
      throw new AppError('server', /quota|policy|row-level/i.test(error.message) ? 'Dosya alanın dolu (1 GB).' : 'Fotoğraf yüklenemedi.', { cause: error });
    }
    return path;
  }

  /** A photo that was uploaded but never made into cards. */
  async discardImage(path: string): Promise<void> {
    await this.db.storage.from(BUCKET).remove([path]);
  }

  async imageUrl(path: string): Promise<string> {
    const { data, error } = await this.db.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
    if (error || !data) throw new AppError('not_found', 'Fotoğraf açılamadı.', { cause: error });
    return data.signedUrl;
  }

  /** Every topic, with its course: what a card can sit on. */
  async topicOptions(): Promise<CardTopicOption[]> {
    const rows = await this.execute(
      'cards.topicOptions',
      this.db
        .from('topics')
        .select('id, title, course_id, week_number, position, course:courses!topics_course_fk(name, code)')
        .order('week_number', { ascending: true, nullsFirst: false })
        .order('position', { ascending: true })
        .limit(2000),
    );
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      courseId: row.course_id,
      courseLabel: row.course.code ?? row.course.name,
      weekNumber: row.week_number,
      position: row.position,
    }));
  }

  /** Exams within a week (and `alsoExamId`, however far), with their topics: their cards come sooner. */
  async examBoosts(today: IsoDate, days: number, alsoExamId: string | null = null): Promise<ExamBoost[]> {
    const near = `and(exam_date.gte.${today},exam_date.lte.${addDays(today, days)})`;
    const rows = await this.execute(
      'cards.examBoosts',
      this.db
        .from('exams')
        .select('id, title, exam_date, exam_topics!exam_topics_exam_fk(topic_id)')
        .or(alsoExamId ? `${near},id.eq.${alsoExamId}` : near)
        .order('exam_date', { ascending: true }),
    );
    return rows.map((row) => ({
      examId: row.id,
      title: row.title,
      examDate: row.exam_date,
      topicIds: row.exam_topics.map((link) => link.topic_id),
    }));
  }
}

export const cardRepository = new CardRepository();
