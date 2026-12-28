import { LMS_AUTO_SYNC_HOURS, type LmsApplyResponse, type LmsSyncResponse } from '@contracts/lms.contract';
import {
  inInbox,
  isActionable,
  isShown,
  type LmsEvent,
  useApplyLms,
  useDismissLms,
  useLmsEvents,
  useLmsLink,
  useSetLmsAttendance,
  useSyncLms,
} from '@entities/lms';
import { useModuleOpen, useProfile } from '@entities/profile';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useEffect, useMemo, useState } from 'react';

/** One quiet sync per page load at most, whichever screen asks first. */
let autoSyncStarted = false;

/** For tests: forget that this page load already synced. */
export const resetAutoSync = (): void => {
  autoSyncStarted = false;
};

/** A sync worth running on its own: connected, and not looked at for a few hours. */
export function wantsAutoSync(link: { connectedAt: string | null; lastSyncAt: string | null } | null | undefined, now = Date.now()): boolean {
  if (!link?.connectedAt) return false;
  if (!link.lastSyncAt) return true;
  return now - Date.parse(link.lastSyncAt) > LMS_AUTO_SYNC_HOURS * 3_600_000;
}

export function syncMessage(result: LmsSyncResponse): { text: string; tone: 'success' | 'info' | 'danger' } {
  if (result.matchedCourses === 0) return { text: 'Önce derslerini Moodle derslerinle eşleştir; radar yalnızca eşleşen dersleri okur.', tone: 'info' };
  const found = result.added + result.updated;
  const parts = [
    result.added > 0 ? `${result.added} yeni` : null,
    result.updated > 0 ? `${result.updated} güncellenmiş` : null,
  ].filter(Boolean);
  const files = result.files > 0 ? ` ${result.files} dosya Dosyalar'a indi.` : '';
  // The first two: what still waits and what was skipped matter as much as what came in.
  const note = result.notes.length > 0 ? ` ${result.notes.slice(0, 2).join(' ')}` : '';
  if (found > 0) return { text: `Okuldan ${parts.join(', ')} güncelleme.${files}${note}`, tone: 'success' };
  return { text: `Yeni bir şey yok: ${result.scanned} kayıt tarandı.${note}`, tone: 'info' };
}

/**
 * The school inbox: what waits, which of it is ticked (every suggestion, until
 * the student unticks it), and the three things that can happen to it —
 * applied as one "/okul" check-in, dismissed (with a moment to take it back),
 * or looked at again in Moodle. Opening the app runs a quiet sync when the
 * last one is a few hours old. Lessons' attendance sessions stay out unless
 * the student turned them on.
 */
export function useLmsInbox() {
  const today = useToday();
  const linkQuery = useLmsLink();
  // Okul takvimi turned off: no quiet sync, nothing waiting — as if Moodle were not connected.
  const open = useModuleOpen('radar');
  const profileKnown = useProfile().data !== undefined;
  const linkData = open ? linkQuery.data : null;
  const connected = linkData?.connectedAt != null;
  const events = useLmsEvents(linkData != null);
  const sync = useSyncLms();
  const apply = useApplyLms();
  const dismiss = useDismissLms();
  const attendance = useSetLmsAttendance();
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<LmsApplyResponse | null>(null);

  const showAttendance = linkData?.showAttendance ?? false;
  const inbox = useMemo(() => (events.data ?? []).filter((event) => isShown(event, showAttendance)), [events.data, showAttendance]);
  const hiddenAttendance = useMemo(
    () => (events.data ?? []).filter((event) => inInbox(event) && !isShown(event, showAttendance)).length,
    [events.data, showAttendance],
  );
  const selected = useMemo(() => inbox.filter((event) => isActionable(event) && !unticked.has(event.id)), [inbox, unticked]);

  const { mutate: syncNow } = sync;
  useEffect(() => {
    // The profile first: a part turned off must not be synced once before that is known.
    if (autoSyncStarted || !profileKnown || !wantsAutoSync(linkData)) return;
    autoSyncStarted = true;
    // Quiet: what went wrong is kept on the connection and shown on the Radar page.
    syncNow(today);
  }, [linkData, profileKnown, syncNow, today]);

  const runSync = useCallback(() => {
    sync.mutate(today, {
      onSuccess: (outcome) => {
        const message = syncMessage(outcome);
        showToast(message.text, message.tone);
      },
      onError: (error) => showToast(describeError(error).message, 'danger'),
    });
  }, [sync, today]);

  const { mutate: saveAttendance } = attendance;
  const setShowAttendance = useCallback(
    (show: boolean) => {
      saveAttendance(show, {
        // While they were off the sync left them out: look again now.
        onSuccess: () => {
          if (show) runSync();
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      });
    },
    [runSync, saveAttendance],
  );

  const toggle = useCallback((event: LmsEvent) => {
    setUnticked((current) => {
      const next = new Set(current);
      if (next.has(event.id)) next.delete(event.id);
      else next.add(event.id);
      return next;
    });
  }, []);

  const applySelected = useCallback(
    (ids: readonly string[] = selected.map((event) => event.id)) => {
      if (ids.length === 0) return;
      apply.mutate(
        { today, ids },
        {
          onSuccess: (outcome) => {
            setResult(outcome);
            showToast(outcome.applied === 1 ? 'Okul güncellemesi plana işlendi.' : `${outcome.applied} okul güncellemesi plana işlendi.`, 'success');
          },
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      );
    },
    [apply, selected, today],
  );

  const ignore = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return;
      dismiss.mutate(
        { ids },
        {
          onSuccess: (count) =>
            showToast(count === 1 ? 'Yoksayıldı.' : `${count} güncelleme yoksayıldı.`, 'info', {
              label: 'Geri al',
              onClick: () => dismiss.mutate({ ids, undo: true }),
            }),
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      );
    },
    [dismiss],
  );

  return {
    link: linkData ?? null,
    linkLoading: linkQuery.isPending,
    linkError: linkQuery.error,
    connected,
    inbox,
    showAttendance,
    setShowAttendance,
    savingAttendance: attendance.isPending,
    /** Attendance sessions waiting in the inbox but hidden by the switch. */
    hiddenAttendance,
    loading: events.isPending && linkData != null,
    error: events.error,
    selectedIds: new Set(selected.map((event) => event.id)),
    selectedCount: selected.length,
    toggle,
    runSync,
    syncing: sync.isPending,
    applySelected,
    applying: apply.isPending,
    ignore,
    result,
    clearResult: () => setResult(null),
  };
}

export type LmsInboxController = ReturnType<typeof useLmsInbox>;
