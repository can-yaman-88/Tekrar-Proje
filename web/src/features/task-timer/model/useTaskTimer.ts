import { coachStepLabel, coachStepOf } from '@domain/session-coach';
import { useStudyStyle } from '@entities/profile';
import { currentStudyDay, useDebriefQueue, useSessionBriefing } from '@entities/session-coach';
import { useTaskSteps, type Task } from '@entities/task';
import {
  elapsedMinutes,
  formatElapsed,
  sumMinutes,
  useDeleteSession,
  useLogManualSession,
  useRunningSession,
  useStartSession,
  useStopSession,
  useTaskSessions,
  type TaskSession,
} from '@entities/task-session';
import { confirmAction } from '@shared/lib/confirm';
import { formatMinutes, formatShortDate, localDateOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  debriefForStop,
  estimateModel,
  measuredBefore,
  parseManualMinutes,
  QUICK_MINUTES,
  sessionRow,
  targetEstimate,
  type SessionRowModel,
  type BriefingTarget,
  type StepTimeModel,
  type TimerTarget,
} from './task-timer.model';

/** Sessions listed before "tümünü göster". */
const VISIBLE_SESSIONS = 5;

const isOpenStatus = (task: Pick<Task, 'status'>): boolean => task.status === 'pending' || task.status === 'in_progress';

/**
 * The study time of one task, from both clocks.
 *
 * Tekrar's own stopwatch lives on the server (`started_at` is a row), so
 * closing the tab, switching tasks or opening the phone never loses the time;
 * the ticking label is the only local state. Focus Timer stretches filed under
 * this task arrive on their own and are listed with the rest.
 *
 * A group task is a container: its steps carry the work, so its card adds up
 * the steps' time as well and shows it step by step — and the clock, like a
 * minute entered by hand, goes to the step the student picks (the first open
 * one unless they pick another). Picking another step while the clock runs
 * saves the time so far on the first and starts the next.
 */
export function useTaskTimer(task: Task) {
  const taskId = task.id;
  const studyStyle = useStudyStyle();
  const stepsQuery = useTaskSteps(task.parentTaskId === null ? task.id : null);
  const steps = useMemo(() => stepsQuery.data ?? [], [stepsQuery.data]);
  const isGroup = steps.length > 0;

  const taskIds = useMemo(() => [task.id, ...steps.map((step) => step.id)], [steps, task.id]);
  const sessionsQuery = useTaskSessions(taskIds);
  const runningQuery = useRunningSession();
  const start = useStartSession();
  const stop = useStopSession();
  const logManual = useLogManualSession();
  const remove = useDeleteSession();

  const running = runningQuery.data ?? null;
  const runningHere = running && taskIds.includes(running.taskId) ? running : null;

  // What the clock is for: the step picked, else the first open one, else the task itself.
  const [picked, setPicked] = useState<string | null>(null);
  const firstOpenStep = steps.find(isOpenStatus)?.id ?? null;
  const target = runningHere?.taskId ?? (picked !== null && taskIds.includes(picked) ? picked : (firstOpenStep ?? taskId));
  const targetStep = steps.find((step) => step.id === target) ?? null;
  // The clock is a value that advances, not a label pushed in from an effect:
  // the first render already shows the right time.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!runningHere) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [runningHere]);

  const [showAll, setShowAll] = useState(false);
  const [customText, setCustomText] = useState('');

  const closed = useMemo(
    () => (sessionsQuery.data ?? []).filter((session) => session.endedAt !== null && (session.minutes ?? 0) > 0),
    [sessionsQuery.data],
  );
  const measured = sumMinutes(closed);
  const liveMinutes = runningHere ? elapsedMinutes(runningHere.startedAt, new Date(now)) : 0;
  const isOpen = isOpenStatus(task);

  const stepTitles = useMemo(() => new Map(steps.map((step) => [step.id, step.title])), [steps]);
  const rows: SessionRowModel[] = useMemo(
    () => closed.map((session) => sessionRow(session, stepTitles)),
    [closed, stepTitles],
  );

  const stepTimes: StepTimeModel[] = useMemo(
    () =>
      steps.map((step) => ({
        id: step.id,
        title: step.title,
        minutesLabel: formatMinutes(sumMinutes(closed.filter((session) => session.taskId === step.id))),
        isDone: step.status === 'completed',
        isRunning: runningHere?.taskId === step.id,
      })),
    [closed, runningHere?.taskId, steps],
  );

  // A group's own estimate is the steps' total once it is shared out among them.
  const estimate = isGroup
    ? steps.reduce((sum, step) => sum + (step.estimatedMinutes ?? 0), 0) || task.estimatedMinutes
    : task.estimatedMinutes;
  const estimateView = estimateModel(measured + liveMinutes, estimate, isOpen);

  const startFor = useCallback(
    (taskToTime: string) => {
      start.mutate(
        { taskId: taskToTime, startedAt: new Date().toISOString() },
        { onError: (error) => showToast(`Zamanlayıcı başlatılamadı. ${describeError(error).message}`, 'danger') },
      );
    },
    [start],
  );
  const onStart = useCallback(() => startFor(target), [startFor, target]);

  /** Another step (or the whole task): picked for the next start, or — while the clock runs — switched to now. */
  const onPickTarget = useCallback(
    (next: string) => {
      if (!taskIds.includes(next)) return;
      setPicked(next);
      if (!runningHere || runningHere.taskId === next) return;
      const minutes = elapsedMinutes(runningHere.startedAt);
      const name = steps.find((step) => step.id === next)?.title ?? 'görevin tamamı';
      // Starting closes the running clock at what it measured, so the switch is one write.
      start.mutate(
        { taskId: next, startedAt: new Date().toISOString() },
        {
          onSuccess: () =>
            showToast(minutes >= 1 ? `${formatMinutes(minutes)} kaydedildi; sayaç "${name}" için çalışıyor.` : `Sayaç "${name}" için çalışıyor.`, 'success'),
          onError: (error) => showToast(`Adım değiştirilemedi. ${describeError(error).message}`, 'danger'),
        },
      );
    },
    [runningHere, start, steps, taskIds],
  );

  /** "▶" on a step: the clock for that step, now. */
  const onStartStep = useCallback(
    (stepId: string) => {
      if (runningHere) onPickTarget(stepId);
      else {
        setPicked(stepId);
        startFor(stepId);
      }
    },
    [onPickTarget, runningHere, startFor],
  );

  const pushDebrief = useDebriefQueue((state) => state.push);
  const dismissDebrief = useDebriefQueue((state) => state.dismiss);

  const onStop = useCallback(() => {
    if (!runningHere) return;
    const minutes = elapsedMinutes(runningHere.startedAt);
    // Yarış Mühendisi: asked at once, while the session is still fresh — the
    // full-screen clock that stopped it may already be gone when the write lands.
    const debrief = debriefForStop({ task, steps, targetId: runningHere.taskId }, closed, minutes, {
      key: runningHere.id,
      on: currentStudyDay(),
    });
    if (debrief) pushDebrief(debrief);
    stop.mutate(
      { sessionId: runningHere.id, minutes },
      {
        onSuccess: () => showToast(`${formatMinutes(minutes)} kaydedildi.`, 'success'),
        onError: (error) => {
          // No session, nothing to ask about.
          if (debrief) dismissDebrief(debrief.key);
          showToast(`Süre kaydedilemedi. ${describeError(error).message}`, 'danger');
        },
      },
    );
  }, [closed, dismissDebrief, pushDebrief, runningHere, steps, stop, task]);

  const discard = useCallback(
    (session: Pick<TaskSession, 'id' | 'clock'>, done: string) =>
      remove.mutate(
        { session },
        {
          onSuccess: () => showToast(done, 'success'),
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      ),
    [remove],
  );

  const onDiscardRunning = useCallback(async () => {
    if (!runningHere) return;
    const confirmed = await confirmAction({
      title: 'Sayaç silinsin mi?',
      message: 'Bu oturum kaydedilmeden kapanır; ölçülen süre hiçbir yere yazılmaz.',
      confirmLabel: 'Sil',
      tone: 'danger',
    });
    if (confirmed) discard(runningHere, 'Oturum silindi.');
  }, [discard, runningHere]);

  const onDeleteSession = useCallback(
    async (row: SessionRowModel) => {
      const fromTimer = row.clock === 'focus_timer';
      const confirmed = await confirmAction({
        title: 'Oturum silinsin mi?',
        message: `${row.whenLabel} · ${row.minutesLabel}${
          fromTimer ? '\n\nFocus Timer’daki kaydı telefonda kalır; orada düzenlersen yeniden gelir.' : ''
        }`,
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (confirmed) discard(row, 'Oturum silindi.');
    },
    [discard],
  );

  const onLogMinutes = useCallback(
    (minutes: number) => {
      logManual.mutate(
        { taskId: target, minutes },
        {
          onSuccess: () => {
            setCustomText('');
            showToast(`${formatMinutes(minutes)} eklendi.`, 'success');
          },
          onError: (error) => showToast(`Süre eklenemedi. ${describeError(error).message}`, 'danger'),
        },
      );
    },
    [logManual, target],
  );

  // Kokpit: what the clock is about to run for, as the briefing shows it.
  const targetTask = targetStep ?? task;
  const briefingTarget: BriefingTarget = {
    id: target,
    title: targetTask.title,
    groupTitle: targetStep ? task.title : null,
    typeLabel: coachStepLabel(coachStepOf(targetTask.type, targetTask.source), studyStyle),
    estimate: targetEstimate({ task, steps, targetId: target }),
    measured: measuredBefore({ task, steps, targetId: target }, closed),
    topicId: task.topic.id,
    topicTitle: task.topic.title,
    courseLabel: task.course.code ?? task.course.name,
  };
  // The focus note, once the briefing asked for it: on the full-screen clock too.
  const focusNote = useSessionBriefing(target, false).data?.note ?? null;

  const customMinutes = parseManualMinutes(customText);
  const latest = closed[0];
  const summary =
    closed.length === 0
      ? null
      : `${closed.length} oturum · son ${formatShortDate(localDateOf(latest?.startedAt ?? ''))}${
          isGroup ? ' · adımlar dahil' : ''
        }`;

  return {
    title: task.title,
    context: `${task.course.name} › ${task.topic.title}`,
    /** The step the clock runs for (or will), on a group task; null when it is the task itself. */
    stepTitle: targetStep?.title ?? null,
    /** What the clock can be for: the task itself, then its steps. Empty for an ordinary task. */
    targets: (isGroup
      ? [
          { id: taskId, title: 'Görevin tamamı', isDone: !isOpen },
          ...steps.map((step) => ({ id: step.id, title: step.title, isDone: !isOpenStatus(step) })),
        ]
      : []) satisfies TimerTarget[],
    target,
    onPickTarget,
    onStartStep,
    isLoading: sessionsQuery.isPending,
    isOpen,
    isGroup,
    isRunning: runningHere !== null,
    /** A stopwatch left running on some other task, so the student can be warned. */
    runningElsewhere: running !== null && !taskIds.includes(running.taskId),
    elapsedLabel: runningHere ? formatElapsed(runningHere.startedAt, new Date(now)) : '00:00',
    totalLabel: formatMinutes(measured + liveMinutes),
    hasTime: measured + liveMinutes > 0,
    summary,
    estimate: estimateView,
    stepTimes,
    sessions: showAll ? rows : rows.slice(0, VISIBLE_SESSIONS),
    hiddenSessions: showAll ? 0 : Math.max(0, rows.length - VISIBLE_SESSIONS),
    onShowAll: () => setShowAll(true),
    quickMinutes: QUICK_MINUTES,
    custom: {
      text: customText,
      isValid: customMinutes !== null,
      onChange: (text: string) => setCustomText(text.replace(/[^0-9]/g, '').slice(0, 3)),
      onSubmit: () => {
        if (customMinutes !== null) onLogMinutes(customMinutes);
      },
    },
    isBusy: start.isPending || stop.isPending || logManual.isPending,
    isRemoving: remove.isPending,
    /** Kokpit's subject: the step or task the clock would run for now. */
    briefingTarget,
    /** The briefing's focus note for it, when one was written. */
    focusNote,
    /** Starts the clock for a step (or the task) picked on the briefing. */
    onStartFor: (id: string) => {
      if (!taskIds.includes(id)) return;
      setPicked(id);
      startFor(id);
    },
    onStart,
    onStop,
    onDiscardRunning: () => void onDiscardRunning(),
    onDeleteSession: (row: SessionRowModel) => void onDeleteSession(row),
    onLogMinutes,
  };
}

export type TaskTimerController = ReturnType<typeof useTaskTimer>;
