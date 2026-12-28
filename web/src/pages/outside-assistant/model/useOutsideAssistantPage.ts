import { useCardAction } from '@entities/assistant';
import {
  collapseLog,
  conversationLog,
  DEFAULT_LOG_FILTER,
  filterLog,
  groupLog,
  logToCsv,
  logToMarkdown,
  type OutsideLogEntry,
  type OutsideLogFilter,
  type OutsideLogGrouping,
  type OutsideLogSort,
  type OutsideToolKind,
  type PendingApproval,
  outsideAiKeys,
  sortLog,
  summarizeLog,
  useClearUnpinnedLog,
  useMarkAllLogRead,
  useOutsideLog,
  useOutsideLogLive,
  useOutsideLogSettings,
  usePendingApprovals,
  useRemoveLogRows,
  useSetLogPinned,
  useSetLogRead,
  useStudentQuestions,
} from '@entities/outside-ai';
import { selectUserId, useSessionStore } from '@entities/session';
import { confirmAction } from '@shared/lib/confirm';
import { localDateOf, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { localStore } from '@shared/lib/storage';
import { OUTSIDE_CONVERSATION_PARAM, OUTSIDE_SESSION_PARAM } from '@shared/config';
import { showToast } from '@shared/lib/toast';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

const VIEW_KEY = 'tekrar.outside-assistant.view';

export interface LogView {
  filter: OutsideLogFilter;
  sort: OutsideLogSort;
  grouping: OutsideLogGrouping;
}

const DEFAULT_VIEW: LogView = { filter: DEFAULT_LOG_FILTER, sort: 'newest', grouping: 'conversation' };

const RANGES = ['today', 'yesterday', 'week', 'month', 'all'];
const STATUSES = ['all', 'done', 'failed', 'running'];
const SORTS = ['newest', 'oldest', 'longest'];
const GROUPINGS = ['conversation', 'day', 'none'];
const KINDS = ['read', 'plan', 'create', 'change', 'question', 'session', 'mas'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The stored view, checked field by field: anything odd falls back to the default (search is never kept). */
export function readView(value: unknown): LogView {
  if (!isRecord(value)) return DEFAULT_VIEW;
  const f = isRecord(value.filter) ? value.filter : {};
  const pick = <T extends string>(raw: unknown, allowed: readonly string[], fallback: T): T =>
    typeof raw === 'string' && allowed.includes(raw) ? (raw as T) : fallback;
  return {
    filter: {
      range: pick(f.range, RANGES, DEFAULT_LOG_FILTER.range),
      status: pick(f.status, STATUSES, DEFAULT_LOG_FILTER.status),
      client: typeof f.client === 'string' ? f.client : null,
      kind: typeof f.kind === 'string' && KINDS.includes(f.kind) ? (f.kind as OutsideToolKind) : null,
      onlyChanges: f.onlyChanges === true,
      onlyUnread: f.onlyUnread === true,
      search: '',
    },
    sort: pick(value.sort, SORTS, DEFAULT_VIEW.sort),
    grouping: pick(value.grouping, GROUPINGS, DEFAULT_VIEW.grouping),
  };
}

function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function useOutsideAssistantPage() {
  const userId = useSessionStore(selectUserId);
  const today = useToday();
  const queryClient = useQueryClient();
  useOutsideLogLive(userId);

  const log = useOutsideLog(userId !== null);
  const pending = usePendingApprovals(userId !== null);
  const settings = useOutsideLogSettings(userId !== null);
  const questions = useStudentQuestions(userId !== null);

  const [view, setViewState] = useState<LogView>(() => readView(localStore.get(VIEW_KEY, null, isRecord)));
  const setView = useCallback((change: (current: LogView) => LogView) => {
    setViewState((current) => {
      const next = change(current);
      localStore.set(VIEW_KEY, { ...next, filter: { ...next.filter, search: '' } });
      return next;
    });
  }, []);
  const setFilter = useCallback(
    (fields: Partial<OutsideLogFilter>) => setView((current) => ({ ...current, filter: { ...current.filter, ...fields } })),
    [setView],
  );

  const entries = useMemo(() => collapseLog(log.data?.rows ?? []), [log.data]);

  // --- One conversation, followed (?konusma=<thread>&oturum=<chat>): what replaced the live canvas ---------
  const [params, setParams] = useSearchParams();
  const watching = params.get(OUTSIDE_CONVERSATION_PARAM);
  const watchingSession = params.get(OUTSIDE_SESSION_PARAM);
  const conversation = useMemo(
    () => (watching ? conversationLog(entries, watching, watchingSession) : null),
    [entries, watching, watchingSession],
  );
  const stopWatching = useCallback(
    () =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete(OUTSIDE_CONVERSATION_PARAM);
          next.delete(OUTSIDE_SESSION_PARAM);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const visible = useMemo(() => sortLog(filterLog(entries, view.filter, today), view.sort), [entries, view, today]);
  const groups = useMemo(() => groupLog(visible, view.grouping, today), [visible, view.grouping, today]);
  const todaySummary = useMemo(
    () => summarizeLog(entries.filter((entry) => localDateOf(entry.startedAt) === today)),
    [entries, today],
  );
  const unread = useMemo(() => entries.filter((entry) => !entry.read).length, [entries]);
  const filtered =
    view.filter.status !== 'all' ||
    view.filter.client !== null ||
    view.filter.kind !== null ||
    view.filter.onlyChanges ||
    view.filter.onlyUnread ||
    view.filter.search.trim() !== '';

  // --- Selection --------------------------------------------------------------
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const toggleSelected = useCallback((key: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const selectAllVisible = useCallback(() => setSelected(new Set(visible.map((entry) => entry.key))), [visible]);
  const clearSelection = useCallback(() => {
    setSelected(new Set());
    setSelecting(false);
  }, []);
  const selectedEntries = useMemo(() => visible.filter((entry) => selected.has(entry.key)), [visible, selected]);

  // --- Line actions -----------------------------------------------------------
  const setRead = useSetLogRead();
  const markAll = useMarkAllLogRead();
  const setPinned = useSetLogPinned();
  const removeRows = useRemoveLogRows();
  const clearUnpinned = useClearUnpinnedLog();
  const failed = (error: unknown) => showToast(describeError(error).message, 'danger');

  const rowIdsOf = (list: readonly OutsideLogEntry[]) => list.flatMap((entry) => entry.rowIds);

  const markRead = useCallback(
    (entry: OutsideLogEntry, read = true) => {
      if (entry.read === read) return;
      setRead.mutate({ rowIds: entry.rowIds, read }, { onError: failed });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mutate is stable
    [],
  );

  const actions = {
    markRead,
    markAllRead: () =>
      markAll.mutate(undefined, { onSuccess: () => showToast('Hepsi okundu sayıldı.', 'success'), onError: failed }),
    markSelectedRead: () => {
      setRead.mutate({ rowIds: rowIdsOf(selectedEntries), read: true }, { onError: failed });
      clearSelection();
    },
    togglePin: (entry: OutsideLogEntry) =>
      setPinned.mutate(
        { rowIds: entry.rowIds, pinned: !entry.pinned },
        {
          onSuccess: () =>
            showToast(entry.pinned ? 'Sabitleme kaldırıldı.' : 'Sabitlendi. Sabit satırlar otomatik silinmez.', 'success'),
          onError: failed,
        },
      ),
    pinSelected: () => {
      setPinned.mutate({ rowIds: rowIdsOf(selectedEntries), pinned: true }, { onError: failed });
      clearSelection();
    },
    remove: async (list: readonly OutsideLogEntry[]) => {
      if (list.length === 0) return;
      const ok = await confirmAction({
        title: list.length === 1 ? 'Bu satır silinsin mi?' : `${list.length} satır silinsin mi?`,
        message:
          'Yalnızca bu sayfadaki kayıt silinir. Yapay zekânın yaptığı değişiklikler ve sohbetteki cevaplar yerinde kalır.',
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (!ok) return;
      removeRows.mutate(
        { rowIds: rowIdsOf(list) },
        { onSuccess: () => showToast(list.length === 1 ? 'Satır silindi.' : `${list.length} satır silindi.`, 'success'), onError: failed },
      );
      setSelected((current) => {
        const next = new Set(current);
        for (const entry of list) next.delete(entry.key);
        return next;
      });
    },
    clearAll: async () => {
      const ok = await confirmAction({
        title: 'Günlük temizlensin mi?',
        message: 'Sabitlediğin satırlar dışında bütün günlük silinir. Yapay zekânın yaptığı değişiklikler yerinde kalır.',
        confirmLabel: 'Temizle',
        tone: 'danger',
      });
      if (!ok) return;
      clearUnpinned.mutate(undefined, { onSuccess: () => showToast('Günlük temizlendi.', 'success'), onError: failed });
      clearSelection();
    },
    exportCsv: () => {
      download(`dis-asistan-${today}.csv`, logToCsv(selectedEntries.length > 0 ? selectedEntries : visible), 'text/csv;charset=utf-8');
    },
    exportMarkdown: () => {
      download(
        `dis-asistan-${today}.md`,
        logToMarkdown(selectedEntries.length > 0 ? selectedEntries : visible, today),
        'text/markdown;charset=utf-8',
      );
    },
  };

  // --- Approvals: expired ones dismissed on their own ----------------------------
  const card = useCardAction();
  const [pendingCardOp, setPendingCardOp] = useState<string | null>(null);
  const tried = useRef(new Set<string>());
  const dismissExpired = settings.data?.ready === true && settings.data.dismissExpired;
  const expired = useMemo(() => (pending.data ?? []).filter((item) => item.expired), [pending.data]);

  useEffect(() => {
    if (!dismissExpired) return;
    const todo = expired.filter((item) => !tried.current.has(item.key));
    if (todo.length === 0) return;
    for (const item of todo) tried.current.add(item.key);
    void Promise.allSettled(
      todo.map((item) =>
        card.mutateAsync({ threadId: item.threadId, messageId: item.messageId, cardId: item.card.id, op: 'dismiss', today }),
      ),
    ).then((results) => {
      const done = results.filter((result) => result.status === 'fulfilled').length;
      if (done > 0) {
        showToast(
          done === 1 ? 'Süresi geçen bir öneri kendiliğinden kaldırıldı.' : `Süresi geçen ${done} öneri kendiliğinden kaldırıldı.`,
          'info',
        );
      }
      void queryClient.invalidateQueries({ queryKey: outsideAiKeys.pending() });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mutateAsync is stable
  }, [dismissExpired, expired, today, queryClient]);

  const dismissMany = useCallback(
    async (items: readonly PendingApproval[]) => {
      if (items.length === 0) return;
      const ok = await confirmAction({
        title: items.length === 1 ? 'Bu öneri kaldırılsın mı?' : `${items.length} öneri kaldırılsın mı?`,
        message: 'Kaldırılan öneriler uygulanmaz; hiçbir görevin değişmez. Sohbette “reddedildi” olarak kalırlar.',
        confirmLabel: 'Kaldır',
      });
      if (!ok) return;
      const results = await Promise.allSettled(
        items.map((item) =>
          card.mutateAsync({ threadId: item.threadId, messageId: item.messageId, cardId: item.card.id, op: 'dismiss', today }),
        ),
      );
      const done = results.filter((result) => result.status === 'fulfilled').length;
      if (done > 0) showToast(done === 1 ? 'Öneri kaldırıldı.' : `${done} öneri kaldırıldı.`, 'success');
      if (done < items.length) showToast('Bazı öneriler kaldırılamadı; sohbetinden dene.', 'danger');
      void queryClient.invalidateQueries({ queryKey: outsideAiKeys.pending() });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mutateAsync is stable
    [today, queryClient],
  );

  const openQuestions = useMemo(() => (questions.data ?? []).filter((row) => row.answeredAt === null), [questions.data]);
  const waiting = (pending.data ?? []).filter((item) => !(dismissExpired && item.expired));

  return {
    today,
    log,
    ready: (log.data?.ready ?? true) && (settings.data?.ready ?? true),
    entries,
    visible,
    groups,
    todaySummary,
    unread,
    filtered,
    view,
    conversation,
    stopWatching,
    setView,
    setFilter,
    resetFilter: () => setView((current) => ({ ...current, filter: { ...DEFAULT_LOG_FILTER, range: current.filter.range } })),
    selecting,
    setSelecting,
    selected,
    selectedEntries,
    toggleSelected,
    selectAllVisible,
    clearSelection,
    actions,
    pending,
    waiting,
    settings,
    pendingCardOp,
    setPendingCardOp,
    dismissMany,
    openQuestions,
    questions,
  };
}

export type OutsideAssistantPageModel = ReturnType<typeof useOutsideAssistantPage>;
