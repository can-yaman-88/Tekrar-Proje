import { weekdaysLabel } from '@domain/mas-day';
import { projectInk, useMasRoutines, useUpdateMasRoutine, type MasProject, type MasRoutine } from '@entities/mas';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Skeleton, Switch } from '@shared/ui';
import { Clock, Plus, Repeat } from 'lucide-react';
import { useState } from 'react';
import { RoutineDialog } from './RoutineDialog';

/** Rutinler: the student's recurring work, each with its days and time; a switch pauses one. */
export function RoutinesPanel({ projects }: { projects: readonly MasProject[] }) {
  const routines = useMasRoutines();
  const update = useUpdateMasRoutine();
  const [dialog, setDialog] = useState<{ open: boolean; routine: MasRoutine | null }>({ open: false, routine: null });
  const byId = new Map(projects.map((project) => [project.id, project]));
  const list = routines.data ?? [];
  return (
    <section aria-labelledby="routines-title" className="neon-panel">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Repeat className="size-[18px] text-primary" aria-hidden />
        <h2 id="routines-title" className="font-mono text-sm font-semibold tracking-wide uppercase">
          Rutinler
        </h2>
        <button
          type="button"
          onClick={() => setDialog({ open: true, routine: null })}
          className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-fg-muted hover:bg-surface-hover hover:text-primary"
        >
          <Plus className="size-3.5" aria-hidden /> Yeni rutin
        </button>
      </header>
      {routines.isPending ? (
        <div className="space-y-2 p-4">
          <Skeleton className="h-10 w-full" />
        </div>
      ) : list.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-fg-subtle">Her gün ya da haftanın belli günleri yaptığın işleri (spor, ilaç, okuma) bir kez yaz; günlerine kendiliğinden gelsin.</p>
      ) : (
        <ul className="divide-y divide-border">
          {list.map((routine) => {
            const project = routine.projectId ? byId.get(routine.projectId) : undefined;
            return (
              <li key={routine.id} className={cn('flex items-center gap-3 px-4 py-2.5', !routine.active && 'opacity-60')}>
                <button type="button" onClick={() => setDialog({ open: true, routine })} className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-sm text-fg">{routine.title}</span>
                  <span className="flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
                    <span>{weekdaysLabel(routine.weekdays)}</span>
                    {routine.startTime ? (
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <Clock className="size-3" aria-hidden />
                        {routine.startTime}
                      </span>
                    ) : null}
                    <span className="font-mono tabular-nums">{formatMinutes(routine.estimatedMinutes)}</span>
                    {project ? (
                      <span className="inline-flex items-center gap-1">
                        <span className="size-1.5 rounded-full" style={{ backgroundColor: projectInk(project.color) }} aria-hidden />
                        {project.title}
                      </span>
                    ) : null}
                  </span>
                </button>
                <Switch
                  checked={routine.active}
                  label={routine.active ? `${routine.title}: duraklat` : `${routine.title}: sürdür`}
                  onChange={(active) =>
                    update.mutate(
                      { id: routine.id, changes: { active } },
                      { onError: (error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger') },
                    )
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
      <RoutineDialog open={dialog.open} onClose={() => setDialog({ open: false, routine: null })} projects={projects} routine={dialog.routine} />
    </section>
  );
}
