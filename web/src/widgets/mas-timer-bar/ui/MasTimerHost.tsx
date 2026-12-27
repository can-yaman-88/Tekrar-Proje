import { useMasProjects } from '@entities/mas';
import { MasStopDialog, useElapsed, useMasTimer, useMasTimerUi } from '@features/mas-timer';
import { estimateModel, TimerFullscreen } from '@features/task-timer';
import { projectPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Maximize2, Square, Trash2 } from 'lucide-react';
import { Link } from 'react-router';

/**
 * The MAS clock wherever the student is: a pill at the bottom while it runs
 * (the task, the time, ⛶ and ⏹), the full screen on demand, and "Nerede
 * kaldın?" once it stops. Mounted once, in the app shell.
 */
export function MasTimerHost() {
  const timer = useMasTimer();
  const fullscreen = useMasTimerUi((state) => state.fullscreen);
  const setFullscreen = useMasTimerUi((state) => state.setFullscreen);
  const projects = useMasProjects();
  const session = timer.session;
  const elapsed = useElapsed(session?.startedAt ?? null);
  const project = session?.taskProjectId ? (projects.data ?? []).find((one) => one.id === session.taskProjectId) : undefined;

  return (
    <>
      {session && !fullscreen ? (
        <div
          role="status"
          aria-label="MAS sayacı çalışıyor"
          className="fixed bottom-[calc(1rem+var(--toast-offset,0px)+var(--menu-height))] left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border border-primary/60 bg-surface/95 py-2 pr-2 pl-3 shadow-lg backdrop-blur neon-ring"
        >
          <span className="size-2 shrink-0 animate-pulse rounded-full bg-primary" aria-hidden />
          <span className="font-mono text-xs tracking-wider text-fg-muted uppercase">MAS</span>
          <span className="min-w-0 truncate text-sm text-fg">
            {project ? (
              <Link to={projectPath(project.id)} className="hover:text-primary">
                {session.taskTitle ?? 'Görev'}
              </Link>
            ) : (
              (session.taskTitle ?? 'Silinmiş görev')
            )}
          </span>
          <span className="font-mono text-sm text-primary tabular-nums">{elapsed.label}</span>
          <button
            type="button"
            onClick={() => setFullscreen(true)}
            aria-label="Tam ekran"
            className="grid size-8 place-items-center rounded-full text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <Maximize2 className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            onClick={timer.discard}
            aria-label="Kaydetmeden kapat"
            className="hidden size-8 place-items-center rounded-full text-fg-muted hover:bg-surface-hover hover:text-danger sm:grid"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            onClick={timer.stop}
            disabled={timer.busy}
            className={cn('inline-flex h-8 items-center gap-2 rounded-full bg-primary px-3 text-xs font-medium text-on-primary', timer.busy && 'opacity-60')}
          >
            <Square className="size-3.5" aria-hidden /> Bitir
          </button>
        </div>
      ) : null}
      {session && fullscreen ? (
        <TimerFullscreen
          elapsedLabel={elapsed.label}
          title={session.taskTitle ?? 'MAS görevi'}
          context={project ? `MAS › ${project.title}` : 'MAS › günlük iş'}
          focusNote={project?.anchorNext ? `Sıradaki adım: ${project.anchorNext}` : null}
          estimate={estimateModel(elapsed.minutes, session.taskEstimate, true)}
          busy={timer.busy}
          onStop={timer.stop}
          onDiscard={timer.discard}
          onClose={() => setFullscreen(false)}
        />
      ) : null}
      <MasStopDialog />
    </>
  );
}
