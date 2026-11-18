import type { IsoDate } from '@contracts/enums.contract';
import {
  type DebriefBookOutcome,
  DebriefBookOutcomeSchema,
  type DebriefCause,
  DebriefCauseSchema,
  type DebriefLabelResponse,
  DebriefLabelResponseSchema,
  type DebriefQuestionResponse,
  DebriefQuestionResponseSchema,
  type DebriefTrigger,
  DebriefTriggerSchema,
  type RecordDebriefResult,
  RecordDebriefResultSchema,
  type SessionBriefingResponse,
  SessionBriefingResponseSchema,
} from '@contracts/session-coach.contract';
import { BaseRepository } from '@shared/api/repository';
import { invokeEdgeFunction } from '@shared/api/supabase';
import { AppError } from '@shared/lib/errors';
import type { SessionDebrief } from '../domain/session-debrief';

/**
 * How long each answer is worth waiting for. A briefing that comes after the
 * session started is shown on the full-screen clock instead; a question that
 * comes late is never needed — the template is already on screen.
 */
const TIMEOUT_MS = { briefing: 60_000, question: 40_000, label: 80_000 } as const;

export interface RecordDebriefInput {
  /** Chosen in the browser, so a replay lands once. */
  id: string;
  taskId: string;
  on: IsoDate;
  reason: DebriefTrigger;
  estimate: number | null;
  actual: number;
  cause: DebriefCause | null;
  body: string | null;
  question: string | null;
  /** Ask for a mistake-book entry (a concrete sentence about the topic). */
  toBook: boolean;
  /** The new entry's id, chosen in the browser so the entry shown at once is the real one. */
  mistakeId: string | null;
}

const NOTE_SELECT =
  'id, task_id, topic_id, mistake_id, local_date, reason, estimate_minutes, actual_minutes, cause, body, label, book, created_at, task:tasks!session_debriefs_task_fk(title), topic:topics!session_debriefs_topic_fk(title, course:courses!topics_course_fk(name, code))';

export class SessionCoachRepository extends BaseRepository {
  /** Kokpit: a focus note for the session about to start (null without a history). */
  briefing(taskId: string): Promise<SessionBriefingResponse> {
    return invokeEdgeFunction('session-coach', { action: 'briefing', taskId }, SessionBriefingResponseSchema, undefined, TIMEOUT_MS.briefing);
  }

  /** Yarış Mühendisi: the question to ask, and the chips to answer with. */
  question(input: { taskId: string; trigger: DebriefTrigger; estimateMinutes: number | null; actualMinutes: number }): Promise<DebriefQuestionResponse> {
    return invokeEdgeFunction('session-coach', { action: 'question', ...input }, DebriefQuestionResponseSchema, undefined, TIMEOUT_MS.question);
  }

  /** A short label for a saved note's sentence (and its mistake-book entry); the sentence is never changed. */
  label(debriefId: string): Promise<DebriefLabelResponse> {
    return invokeEdgeFunction('session-coach', { action: 'label', debriefId }, DebriefLabelResponseSchema, undefined, TIMEOUT_MS.label);
  }

  /** Writes the note (and, by the book's rules, its entry). Safe to repeat. */
  async record(input: RecordDebriefInput): Promise<RecordDebriefResult> {
    const raw = await this.execute(
      'session_debriefs.record',
      this.db.rpc('record_session_debrief', {
        p_id: input.id,
        p_task_id: input.taskId,
        p_on: input.on,
        p_reason: input.reason,
        p_actual_minutes: Math.max(0, Math.min(1440, Math.round(input.actual))),
        ...(input.estimate === null ? {} : { p_estimate_minutes: Math.max(0, Math.min(1440, Math.round(input.estimate))) }),
        ...(input.cause === null ? {} : { p_cause: input.cause }),
        ...(input.body === null ? {} : { p_body: input.body }),
        ...(input.question === null ? {} : { p_question: input.question.slice(0, 300) }),
        p_to_book: input.toBook,
        ...(input.mistakeId === null ? {} : { p_mistake_id: input.mistakeId }),
      }),
    );
    const parsed = RecordDebriefResultSchema.safeParse(raw);
    if (!parsed.success) throw new AppError('server', 'Sunucudan beklenmeyen yanıt geldi.', { cause: parsed.error });
    return parsed.data;
  }

  /** The notes of one study day, oldest first — what the evening check-in shows. */
  async listForDay(on: IsoDate): Promise<SessionDebrief[]> {
    const rows = await this.execute(
      'session_debriefs.listForDay',
      this.db.from('session_debriefs').select(NOTE_SELECT).eq('local_date', on).order('created_at', { ascending: true }).limit(50),
    );
    return rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      taskTitle: row.task?.title ?? null,
      topicId: row.topic_id,
      topicTitle: row.topic.title,
      courseLabel: row.topic.course.code ?? row.topic.course.name,
      mistakeId: row.mistake_id,
      localDate: row.local_date,
      reason: DebriefTriggerSchema.safeParse(row.reason).data ?? 'unfinished',
      estimate: row.estimate_minutes,
      actual: row.actual_minutes,
      cause: DebriefCauseSchema.safeParse(row.cause).data ?? null,
      body: row.body,
      label: row.label,
      book: (DebriefBookOutcomeSchema.safeParse(row.book).data ?? 'note_only') satisfies DebriefBookOutcome,
      createdAt: row.created_at,
      isPending: false,
    }));
  }

  /** "Bu notu sil": the note goes; a mistake-book entry it made stays, the book has its own delete. */
  async remove(id: string): Promise<void> {
    await this.execute('session_debriefs.remove', this.db.from('session_debriefs').delete().eq('id', id));
  }
}

export const sessionCoachRepository = new SessionCoachRepository();
