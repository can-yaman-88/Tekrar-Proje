import { MISTAKE_TAGS, type MistakeTag } from '@contracts/assistant.contract';
import { BaseRepository } from '@shared/api/repository';
import { AppError, fromPostgrestError, toAppError } from '@shared/lib/errors';
import type { PostgrestError } from '@supabase/supabase-js';
import { normalizeCorrection, normalizeMistake, type TopicMistake, type TopicMistakeWithContext } from '../domain/topic-mistake';

/** With how many files each entry carries, its "Doğrusu", error tags, recurrence and reopen count (3.4). */
const MISTAKE_SELECT =
  'id, topic_id, body, concept, correction, tags, occurrences, reopened_count, last_seen_at, task_id, source_daily_log_id, created_at, resolved_at, files:attachments!attachments_mistake_fk(count)';
/** Fallback before 20261205000500 / 20261020000100: older columns only. */
const MISTAKE_SELECT_BEFORE_CORRECTIONS =
  'id, topic_id, body, concept, task_id, source_daily_log_id, created_at, resolved_at, files:attachments!attachments_mistake_fk(count)';
/** Postgres' "undefined column". */
const UNDEFINED_COLUMN = '42703';
/** Learnt on the first read: false on a database without corrections, so no read asks twice. */
let correctionsReady: boolean | null = null;
/** Whether "Doğrusu" can be written here; null until the book was read once. */
export const mistakeCorrectionsReady = (): boolean | null => correctionsReady;

type MistakeRow = {
  id: string;
  topic_id: string;
  body: string;
  concept: string | null;
  correction?: string | null;
  tags?: string[] | null;
  occurrences?: number | null;
  reopened_count?: number | null;
  last_seen_at?: string | null;
  task_id: string | null;
  source_daily_log_id: string | null;
  created_at: string;
  resolved_at: string | null;
  files: { count: number }[];
};

const VALID_MISTAKE_TAGS = new Set<string>(MISTAKE_TAGS);

const toMistake = (row: MistakeRow): TopicMistake => ({
  id: row.id,
  topicId: row.topic_id,
  body: row.body,
  concept: row.concept,
  correction: row.correction ?? null,
  taskId: row.task_id,
  fromCheckin: row.source_daily_log_id !== null,
  createdAt: row.created_at,
  resolvedAt: row.resolved_at,
  fileCount: row.files[0]?.count ?? 0,
  tags: (row.tags ?? []).filter((tag): tag is MistakeTag => VALID_MISTAKE_TAGS.has(tag)),
  occurrences: row.occurrences ?? 1,
  reopenedCount: row.reopened_count ?? 0,
  lastSeenAt: row.last_seen_at ?? row.created_at,
});

/**
 * Enough of the topic, course and task to file and explain each entry on the
 * notebook screen; the topic's week and place keep each course in syllabus order.
 */
const CONTEXT_JOINS =
  'topic:topics!topic_mistakes_topic_fk(title, week_number, position, course:courses!topics_course_fk(name, code)), task:tasks!topic_mistakes_task_fk(title)';
const MISTAKE_WITH_CONTEXT = `${MISTAKE_SELECT}, ${CONTEXT_JOINS}` as const;

export class TopicMistakeRepository extends BaseRepository {
  /**
   * Rows read with `columns` — the full set, or the one from before
   * corrections when the database does not have them yet (then once more,
   * without, and never with again in this tab).
   */
  private async readRows<T>(
    operation: string,
    run: (columns: 'full' | 'before') => PromiseLike<{ data: T[] | null; error: PostgrestError | null }>,
  ): Promise<T[]> {
    let result = await run(correctionsReady === false ? 'before' : 'full');
    if (result.error?.code === UNDEFINED_COLUMN && correctionsReady !== false) {
      correctionsReady = false;
      result = await run('before');
    } else if (!result.error && correctionsReady === null) {
      correctionsReady = true;
    }
    if (result.error) throw fromPostgrestError(result.error, operation);
    return result.data ?? [];
  }

  /** The whole book, newest first, grouped later by course and topic. */
  async listAll(includeResolved: boolean): Promise<TopicMistakeWithContext[]> {
    const rows = await this.readRows('topic_mistakes.listAll', (columns) => {
      const query = this.db
        .from('topic_mistakes')
        .select(columns === 'full' ? MISTAKE_WITH_CONTEXT : (`${MISTAKE_SELECT_BEFORE_CORRECTIONS}, ${CONTEXT_JOINS}` as typeof MISTAKE_WITH_CONTEXT))
        .order('created_at', { ascending: false })
        .limit(400);
      return includeResolved ? query : query.is('resolved_at', null);
    });
    return rows.map((row) => ({
      ...toMistake(row),
      topicTitle: row.topic.title,
      topicWeek: row.topic.week_number,
      topicPosition: row.topic.position,
      courseLabel: row.topic.course.code ?? row.topic.course.name,
      taskTitle: row.task?.title ?? null,
    }));
  }

  /** Entries for one topic, newest first; resolved ones only when asked for. */
  async listForTopic(topicId: string, includeResolved = false): Promise<TopicMistake[]> {
    const rows = await this.readRows('topic_mistakes.listForTopic', (columns) => {
      const query = this.db
        .from('topic_mistakes')
        .select(columns === 'full' ? MISTAKE_SELECT : (MISTAKE_SELECT_BEFORE_CORRECTIONS as typeof MISTAKE_SELECT))
        .eq('topic_id', topicId)
        .order('created_at', { ascending: false })
        .limit(includeResolved ? 50 : 10);
      return includeResolved ? query : query.is('resolved_at', null);
    });
    return rows.map(toMistake);
  }

  /** Open entries across several topics — the exam screen asks for all of them at once. */
  async listForTopics(topicIds: readonly string[]): Promise<TopicMistake[]> {
    if (topicIds.length === 0) return [];
    const rows = await this.readRows('topic_mistakes.listForTopics', (columns) =>
      this.db
        .from('topic_mistakes')
        .select(columns === 'full' ? MISTAKE_SELECT : (MISTAKE_SELECT_BEFORE_CORRECTIONS as typeof MISTAKE_SELECT))
        .in('topic_id', [...topicIds])
        .is('resolved_at', null)
        .order('created_at', { ascending: false })
        .limit(100),
    );
    return rows.map(toMistake);
  }

  /** "Bunu artık biliyorum" — the entry stays, but stops being shown. */
  async resolve(mistakeId: string, at: string = new Date().toISOString()): Promise<void> {
    await this.execute(
      'topic_mistakes.resolve',
      this.db.from('topic_mistakes').update({ resolved_at: at }).eq('id', mistakeId).select('id').single(),
    );
  }

  /** "Yanlışlıkla işaretledim" / "yine takıldım" — back on the open list. */
  async reopen(mistakeId: string): Promise<void> {
    await this.execute(
      'topic_mistakes.reopen',
      this.db
        .from('topic_mistakes')
        .update({ resolved_at: null, resolved_by_daily_log_id: null })
        .eq('id', mistakeId)
        .select('id')
        .single(),
    );
  }

  /** Fixes the wording — the sentence is what gets read before the next round. */
  async update(mistakeId: string, body: string, concept: string | null): Promise<void> {
    const clean = normalizeMistake(body, concept);
    if (!clean) throw new AppError('validation', 'Takıldığın yeri en az iki harfle yaz.');
    await this.execute(
      'topic_mistakes.update',
      this.db
        .from('topic_mistakes')
        .update({ body: clean.body, concept: clean.concept })
        .eq('id', mistakeId)
        .select('id')
        .single(),
    );
  }

  /** "Doğrusu": the right way next to the entry; empty takes it away. */
  async setCorrection(mistakeId: string, text: string): Promise<void> {
    const { error } = await this.db
      .from('topic_mistakes')
      .update({ correction: normalizeCorrection(text) })
      .eq('id', mistakeId)
      .select('id')
      .single();
    if (error?.code === UNDEFINED_COLUMN) {
      throw new AppError('validation', '"Doğrusu" için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.');
    }
    if (error) throw fromPostgrestError(error, 'topic_mistakes.setCorrection');
  }

  /** Several entries at once — "Belirsizleri sil" on the mistake book. */
  async removeMany(mistakeIds: readonly string[]): Promise<void> {
    if (mistakeIds.length === 0) return;
    await this.execute('topic_mistakes.removeMany', this.db.from('topic_mistakes').delete().in('id', [...mistakeIds]));
  }

  /** Already gone counts as done: a delete replayed after a lost reply must not fail. */
  async remove(mistakeId: string): Promise<void> {
    await this.execute('topic_mistakes.remove', this.db.from('topic_mistakes').delete().eq('id', mistakeId));
  }

  /**
   * Writes a new entry under the id the app chose, so the entry can be shown,
   * edited or resolved before the server has seen it.
   */
  async add(id: string, topicId: string, body: string, concept: string | null = null): Promise<void> {
    const userId = await this.requireUserId();
    const clean = normalizeMistake(body, concept);
    if (!clean) throw new AppError('validation', 'Takıldığın yeri en az iki harfle yaz.');
    try {
      await this.execute(
        'topic_mistakes.add',
        this.db
          .from('topic_mistakes')
          .insert({ id, user_id: userId, topic_id: topicId, body: clean.body, concept: clean.concept }),
      );
    } catch (error) {
      if (toAppError(error).kind !== 'conflict') throw error;
    }
  }
}

export const topicMistakeRepository = new TopicMistakeRepository();

