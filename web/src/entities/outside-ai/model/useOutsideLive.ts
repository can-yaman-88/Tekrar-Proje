import { AssistantInvalidationSchema, type AssistantInvalidation, type CanvasArtifact } from '@contracts/assistant.contract';
import { supabase } from '@shared/api/supabase';
import { useEffect, useRef } from 'react';

/** One tool call of an outside AI, as the open tab hears of it. */
export interface OutsideLiveEvent {
  id: number;
  threadId: string;
  /** The AI's own chat (its MCP session); null on rows from before the log named it. */
  sessionId: string | null;
  /** The answer it is writing (or wrote) in that thread; null for a read that shows nothing. */
  messageId: string | null;
  client: string;
  label: string;
  status: 'running' | 'done' | 'failed';
  /** Screens to refresh: what the call changed. */
  invalidate: AssistantInvalidation[];
  /** What it opened on the canvas, if anything. */
  canvas: CanvasArtifact['kind'] | null;
  /** The MCP tool it called (get_state, preview_plan…), when the server says. */
  tool: string | null;
  createdAt: string;
}

const CANVAS_KINDS: readonly CanvasArtifact['kind'][] = ['material', 'quiz', 'feynman_review', 'research_report'];

/** A row of mcp_live_events, read loosely: an event that does not read is dropped. */
export function toLiveEvent(row: Record<string, unknown>): OutsideLiveEvent | null {
  if (typeof row.id !== 'number' || typeof row.thread_id !== 'string' || typeof row.label !== 'string') return null;
  const status = row.status === 'running' || row.status === 'failed' ? row.status : 'done';
  const invalidate = Array.isArray(row.invalidate)
    ? row.invalidate.flatMap((family) => {
        const parsed = AssistantInvalidationSchema.safeParse(family);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  const canvas = CANVAS_KINDS.find((kind) => kind === row.canvas) ?? null;
  return {
    id: row.id,
    threadId: row.thread_id,
    sessionId: typeof row.session_id === 'string' ? row.session_id : null,
    messageId: typeof row.message_id === 'string' ? row.message_id : null,
    client: typeof row.client === 'string' ? row.client : 'Dış yapay zekâ',
    label: row.label,
    status,
    invalidate,
    canvas,
    tool: typeof row.tool === 'string' && row.tool !== '' ? row.tool : null,
    createdAt: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
  };
}

/**
 * The live wire of the Dış Asistan log: every tool call an outside AI makes is a row of
 * mcp_live_events, and Realtime brings it to this tab the moment it is
 * written (row level security: only the student's own).
 */
export function useOutsideLiveEvents(
  userId: string | null,
  onEvent: (event: OutsideLiveEvent) => void,
  /** A channel name of its own for each listener, so two listeners never share (and close) one channel. */
  channelKey = 'outside-ai-live',
): void {
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!userId) return;
    const channel = supabase
      .channel(`${channelKey}:${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'mcp_live_events', filter: `user_id=eq.${userId}` },
        (payload) => {
          const event = toLiveEvent(payload.new as Record<string, unknown>);
          if (event) handler.current(event);
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, channelKey]);
}
