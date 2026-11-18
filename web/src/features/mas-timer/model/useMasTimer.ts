import { MAS_SESSION_MAX_MINUTES } from '@contracts/mas.contract';
import { useDiscardMasSession, useRunningMasSession, useStartMasSession, useStopMasSession, type MasTask } from '@entities/mas';
import { formatElapsed } from '@entities/task-session';
import { confirmAction } from '@shared/lib/confirm';
import { formatMinutes } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useEffect, useState } from 'react';
import { useMasTimerUi } from './stop.store';

const onError = (error: Error) => showToast(describeError(error).message, 'danger');

/** "12:34", "1:02:09" — advancing every second while `startedAt` is set. */
export function useElapsed(startedAt: string | null): { label: string; minutes: number } {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  if (!startedAt) return { label: '00:00', minutes: 0 };
  // A clock started after the last tick reads from its start, never before it.
  const at = new Date(Math.max(now, new Date(startedAt).getTime()));
  return { label: formatElapsed(startedAt, at), minutes: Math.max(0, Math.round((at.getTime() - new Date(startedAt).getTime()) / 60_000)) };
}

/**
 * The MAS stopwatch: one clock for all MAS tasks, kept on the server (a
 * running row), so a closed tab or another device never loses the time.
 * Stopping it asks "Nerede kaldın?" (MasStopDialog) for a project's task.
 */
export function useMasTimer() {
  const running = useRunningMasSession();
  const start = useStartMasSession();
  const stop = useStopMasSession();
  const discard = useDiscardMasSession();
  const ask = useMasTimerUi((state) => state.ask);
  const session = running.data ?? null;

  /** Stops the clock; `ask` false only saves (another task's clock is about to start). */
  const stopNow = useCallback(
    (askAfter = true) =>
      new Promise<void>((resolve) => {
        if (!session) {
          resolve();
          return;
        }
        const endedAt = new Date().toISOString();
        stop.mutate(
          { id: session.id, endedAt },
          {
            onSuccess: (closed) => {
              const minutes = closed.minutes ?? 0;
              if (!askAfter) {
                showToast(`${session.taskTitle ?? 'Görev'}: ${formatMinutes(minutes)} kaydedildi.`, 'success');
              } else {
                ask({
                  sessionId: closed.id,
                  taskId: session.taskId,
                  taskTitle: session.taskTitle ?? 'Silinmiş görev',
                  projectId: session.taskProjectId,
                  minutes,
                  estimate: session.taskEstimate,
                });
              }
              if (minutes >= MAS_SESSION_MAX_MINUTES) {
                showToast('Sayaç 12 saatten uzun açık kalmış; en çok 12 saat sayıldı.', 'info');
              }
            },
            onError,
            onSettled: () => resolve(),
          },
        );
      }),
    [ask, session, stop],
  );

  const startFor = useCallback(
    async (task: MasTask) => {
      if (task.status !== 'todo') return;
      if (session?.taskId === task.id) return;
      if (session) {
        const ok = await confirmAction({
          title: 'Sayaç başka bir görevde çalışıyor',
          message: `"${session.taskTitle ?? 'Görev'}" için çalışan sayaç durdurulup kaydedilsin ve "${task.title}" başlasın mı?`,
          confirmLabel: 'Durdur ve başlat',
        });
        if (!ok) return;
        await stopNow(false);
      }
      start.mutate(
        {
          id: crypto.randomUUID(),
          taskId: task.id,
          taskTitle: task.title,
          taskEstimate: task.estimatedMinutes,
          projectId: task.projectId,
          startedAt: new Date().toISOString(),
        },
        { onError },
      );
    },
    [session, start, stopNow],
  );

  const discardNow = useCallback(async () => {
    if (!session) return;
    const ok = await confirmAction({
      title: 'Sayaç kaydedilmeden kapansın mı?',
      message: 'Bu oturumun süresi hiçbir yere yazılmaz.',
      confirmLabel: 'Kaydetme',
      tone: 'danger',
    });
    if (ok) discard.mutate(session.id, { onError });
  }, [discard, session]);

  return {
    session,
    isLoading: running.isPending,
    busy: start.isPending || stop.isPending || discard.isPending,
    isRunningFor: (taskId: string) => session?.taskId === taskId,
    startFor,
    stop: () => void stopNow(true),
    discard: () => void discardNow(),
  };
}

export type MasTimerController = ReturnType<typeof useMasTimer>;
