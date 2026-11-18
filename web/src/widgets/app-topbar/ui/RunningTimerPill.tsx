import { type Task, useTask } from '@entities/task';
import { formatElapsed, useRunningSession } from '@entities/task-session';
import { TimerFullscreen, useTaskTimer } from '@features/task-timer';
import { taskPath } from '@shared/config';
import { Maximize2, Timer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';

/** The full-screen clock for the running task, opened from the top bar on any screen. */
function RunningFullscreen({ task, onClose }: { task: Task; onClose: () => void }) {
  const timer = useTaskTimer(task);
  if (!timer.isRunning && !timer.isBusy) return null;
  return (
    <TimerFullscreen
      elapsedLabel={timer.elapsedLabel}
      title={timer.title}
      context={timer.context}
      focusNote={timer.focusNote}
      step={timer.stepTitle}
      steps={timer.targets}
      currentStep={timer.target}
      onSwitchStep={timer.onPickTarget}
      estimate={timer.estimate}
      busy={timer.isBusy}
      onStop={() => {
        timer.onStop();
        onClose();
      }}
      onDiscard={timer.onDiscardRunning}
      onClose={onClose}
    />
  );
}

/**
 * The stopwatch that is running, wherever it was started — on this tab,
 * another one or the phone — and a way back to its task. Only one can run.
 * A clock on a step of a group leads to the group, where the steps are.
 */
export function RunningTimerPill() {
  const running = useRunningSession().data ?? null;
  const timed = useTask(running?.taskId ?? null).data ?? null;
  const parent = useTask(timed?.parentTaskId ?? null).data ?? null;
  const task = timed?.parentTaskId ? parent : timed;
  const [now, setNow] = useState(() => Date.now());
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  if (!running) return null;
  const elapsed = formatElapsed(running.startedAt, new Date(now));
  return (
    <span className="inline-flex h-8 max-w-72 items-center rounded-full border border-primary/30 bg-primary-muted text-[13px] font-medium text-primary">
      <Link
        to={taskPath(task?.id ?? running.taskId)}
        className="inline-flex h-full min-w-0 items-center gap-2 rounded-l-full pr-1.5 pl-3 hover:text-primary-hover"
        title={timed ? `${task && task.id !== timed.id ? `${task.title} › ` : ''}${timed.title} — sayaç açık` : 'Sayaç açık'}
      >
        <Timer className="size-3.5 shrink-0 animate-pulse" aria-hidden />
        <span className="font-mono tabular-nums">{elapsed}</span>
        {timed ? <span className="hidden min-w-0 truncate text-fg-muted lg:inline">· {timed.title}</span> : null}
        <span className="sr-only">Açık sayacın görevine git</span>
      </Link>
      {task ? (
        <button
          type="button"
          onClick={() => setFullscreen(true)}
          aria-label="Sayacı tam ekranda aç"
          title="Tam ekran (Focus Timer görünümü)"
          className="inline-flex h-full shrink-0 items-center rounded-r-full border-l border-primary/25 px-2 hover:bg-primary/10"
        >
          <Maximize2 className="size-3.5" aria-hidden />
        </button>
      ) : null}
      {fullscreen && task ? <RunningFullscreen task={task} onClose={() => setFullscreen(false)} /> : null}
    </span>
  );
}
