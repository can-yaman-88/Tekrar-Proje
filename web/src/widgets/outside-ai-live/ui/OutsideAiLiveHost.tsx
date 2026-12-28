import { assistantKeys, refreshChanged } from '@entities/assistant';
import {
  OutsideAiDialogHost,
  movesOn,
  type OutsideLiveEvent,
  outsideAiKeys,
  readableDetail,
  toolInfo,
  useOutsideConnections,
  useOutsideLiveEvents,
} from '@entities/outside-ai';
import { selectUserId, useSessionStore } from '@entities/session';
import { OUTSIDE_CONVERSATION_PARAM, OUTSIDE_SESSION_PARAM, outsideConversationPath, paths } from '@shared/config';
import { isBoolean, localStore } from '@shared/lib/storage';
import { Spinner } from '@shared/ui';
import { useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Plug, ScrollText, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

/**
 * "Takip": a Dış Asistan tab that is following one conversation moves on to
 * the next one the outside AI starts, so a tab left open beside the AI's chat
 * always shows what it is doing now.
 */
const FOLLOW_KEY = 'tekrar.outside-ai.follow';
/** A finished line stays this long. */
const DONE_VISIBLE_MS = 12_000;

const CANVAS_WORD = { material: 'bir belge', quiz: 'bir sınav', feynman_review: 'bir Feynman kontrolü', research_report: 'bir rapor' } as const;

/**
 * The live line, on every screen: when an outside AI (Claude, ChatGPT… over
 * MCP) does something in Tekrar, the screens it changed refresh at once and a
 * line says, in plain words, what it did, with the way to that conversation's
 * log on the Dış Asistan page (which replaced the old live canvas).
 */
export function OutsideAiLiveHost() {
  const userId = useSessionStore(selectUserId);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const where = useRef({ path: location.pathname, search: location.search });
  useEffect(() => {
    where.current = { path: location.pathname, search: location.search };
  }, [location.pathname, location.search]);
  const [follow, setFollow] = useState(() => localStore.get(FOLLOW_KEY, true, isBoolean));
  const following = useRef(follow);
  useEffect(() => {
    following.current = follow;
    localStore.set(FOLLOW_KEY, follow);
  }, [follow]);
  const [event, setEvent] = useState<OutsideLiveEvent | null>(null);

  const onEvent = useCallback(
    (next: OutsideLiveEvent) => {
      void queryClient.invalidateQueries({ queryKey: assistantKeys.messages(next.threadId) });
      void queryClient.invalidateQueries({ queryKey: ['assistant', 'threads'] });
      void queryClient.invalidateQueries({ queryKey: outsideAiKeys.all });
      if (next.status !== 'running') void refreshChanged(queryClient, next.invalidate);
      // A Dış Asistan tab following a conversation moves on to the one the AI is working in now.
      const { path, search } = where.current;
      const query = path === paths.outsideAssistant ? new URLSearchParams(search) : null;
      const watching = query?.get(OUTSIDE_CONVERSATION_PARAM);
      if (following.current && watching && movesOn({ threadId: watching, sessionId: query?.get(OUTSIDE_SESSION_PARAM) ?? null }, next)) {
        navigate(outsideConversationPath(next.threadId, next.sessionId), { replace: true });
      }
      setEvent(next);
    },
    [queryClient, navigate],
  );
  useOutsideLiveEvents(userId, onEvent);
  // Warm on every screen: a 🔌 button knows at once whether there is one AI to open straight away.
  useOutsideConnections(userId !== null);

  useEffect(() => {
    if (!event || event.status === 'running') return;
    const timer = setTimeout(() => setEvent((current) => (current?.id === event.id ? null : current)), DONE_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [event]);

  const logPath = event ? outsideConversationPath(event.threadId, event.sessionId) : null;
  // The Dış Asistan page shows it all, live.
  const pill = event && location.pathname !== paths.outsideAssistant ? event : null;

  // The tree keeps its shape whether a line shows or not: the dialog below must never be mounted anew
  // while it is sending (it would send the hand-off twice).
  return (
    <>
      {/* The one "Dış yapay zekâyla çalış" dialog of the app, for every 🔌 button and menu item. */}
      <OutsideAiDialogHost />
      {pill && logPath ? <LiveLine event={pill} onOpen={() => navigate(logPath)} follow={follow} onFollow={setFollow} onClose={() => setEvent(null)} /> : null}
    </>
  );
}

function LiveLine({
  event,
  onOpen,
  follow,
  onFollow,
  onClose,
}: {
  event: OutsideLiveEvent;
  onOpen: () => void;
  follow: boolean;
  onFollow: (on: boolean) => void;
  onClose: () => void;
}) {
  const opened = event.canvas && event.status === 'done' ? ` · ${CANVAS_WORD[event.canvas]} açtı` : '';
  // The server's line, without Markdown or handle brackets; the tool's plain name when there is no line.
  const said = readableDetail(event.label) ?? toolInfo(event.tool)?.title ?? 'Bir işlem yaptı';
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-4 bottom-[calc(1rem+var(--toast-offset,0px)+var(--menu-height))] z-40 flex max-w-[min(28rem,calc(100vw-2rem))] items-center gap-2 rounded-2xl border border-primary/50 bg-surface/95 py-2 pr-2 pl-3 shadow-lg backdrop-blur neon-ring"
    >
      {event.status === 'running' ? (
        <Spinner className="size-4 text-primary" />
      ) : event.status === 'failed' ? (
        <CircleAlert className="size-4 shrink-0 text-danger" aria-hidden />
      ) : (
        <Plug className="size-4 shrink-0 text-fg-muted" aria-hidden />
      )}
      <span className="min-w-0 flex-1 text-sm text-fg">
        <span className="font-semibold">{event.client}</span>
        <span className="text-fg-muted"> · </span>
        <span className="line-clamp-2">
          {said}
          {opened}
          {event.status === 'running' ? '…' : ''}
        </span>
      </span>
      <button
        type="button"
        onClick={onOpen}
        className="inline-flex shrink-0 items-center gap-2 rounded-full bg-primary-muted px-3 py-1 text-xs font-medium text-primary hover:bg-primary hover:text-on-primary"
      >
        <ScrollText className="size-3.5" aria-hidden />
        Günlüğü aç
      </button>
      <label className="flex shrink-0 cursor-pointer items-center gap-1 px-1 text-xs text-fg-muted" title="Dış Asistan'da bir konuşmayı izlerken yapay zekâ yeni konuşmaya geçince sen de kendiliğinden geç">
        <input type="checkbox" className="size-3.5 accent-primary" checked={follow} onChange={(change) => onFollow(change.target.checked)} />
        Takip
      </label>
      <button
        type="button"
        aria-label="Kapat"
        onClick={onClose}
        className="grid size-7 shrink-0 place-items-center rounded-full text-fg-muted hover:bg-surface-hover hover:text-fg"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
