// Shared helper for writing composite events into `public.change_events` (Faz 2b · 6.1, B.5).
// Best-effort: logging must never fail or roll back the student's actual action (KARARLAR #9).
import type { Json } from './database.types.ts';
import type { TypedClient } from './supabase.ts';

export const CHANGE_EVENT_ACTORS = [
  'student',
  'claude_chat',
  'claude_scheduled',
  'tekrar_assistant',
  'system',
] as const;
export type ChangeEventActor = (typeof CHANGE_EVENT_ACTORS)[number];

export const CHANGE_EVENT_KINDS = [
  'task_completed',
  'task_moved',
  'task_added',
  'task_removed',
  'card_applied',
  'card_dismissed',
  'card_undone',
  'note_edited',
  'exam_changed',
  'quiz_finished',
  'mistake_changed',
  'study_time_logged',
  'checkin_submitted',
] as const;
export type ChangeEventKind = (typeof CHANGE_EVENT_KINDS)[number];

export interface ChangeEventRowRef {
  prefix: string;
  id: string;
}

export interface ChangeEventInput {
  userId: string;
  actor: ChangeEventActor;
  kind: ChangeEventKind;
  summary: string;
  rowRefs?: readonly ChangeEventRowRef[];
  cardRef?: string | null;
  meta?: Record<string, unknown>;
}

/** Writes one meaningful study-side event to `change_events`; swallows DB errors with a warning. */
export async function logChangeEvent(service: TypedClient, input: ChangeEventInput): Promise<void> {
  const summary = input.summary.replace(/\s+/g, ' ').trim().slice(0, 400) || input.kind;
  const seen = new Set<string>();
  const rowRefs: ChangeEventRowRef[] = [];
  for (const ref of input.rowRefs ?? []) {
    if (!ref.prefix || !ref.id) continue;
    const key = `${ref.prefix}:${ref.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rowRefs.push({ prefix: ref.prefix, id: ref.id });
    if (rowRefs.length >= 40) break;
  }
  const { error } = await service.from('change_events').insert({
    user_id: input.userId,
    actor: input.actor,
    kind: input.kind,
    summary,
    row_refs: rowRefs as unknown as Json,
    card_ref: input.cardRef ? input.cardRef.slice(0, 100) : null,
    meta: (input.meta ?? {}) as Json,
  });
  if (error) {
    console.warn(JSON.stringify({ event: 'change_event_log_failed', kind: input.kind, message: error.message }));
  }
}
