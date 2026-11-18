import { monthLabel } from '@domain/mas-goals';
import { projectVars } from '@entities/mas';
import { paths, projectPath } from '@shared/config';
import { formatMinutes } from '@shared/lib/date';
import { Button, Skeleton } from '@shared/ui';
import { CalendarPlus, ChevronRight, FolderKanban, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import type { MasMonthlyModel } from '../../model/useMasMonthly';
import { HandleChip } from '../MilestoneBits';

/**
 * Projects on the monthly page: a goal is always a project's month now. The
 * projects without a goal this month are listed — last month's goal ready to
 * carry forward ("Aralık'ı planla — aynısı mı?") — and each opens its room.
 */
export function ProjectsPanel({ vm }: { vm: MasMonthlyModel }) {
  return (
    <section aria-labelledby="mas-projects-title" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <FolderKanban className="size-[18px] text-primary" aria-hidden />
        <h2 id="mas-projects-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Bu ay hedefi olmayan projeler
        </h2>
        <Link to={paths.projects} className="ml-auto inline-flex items-center gap-1 text-xs text-fg-muted hover:text-primary">
          Tüm projeler <ChevronRight className="size-3.5" aria-hidden />
        </Link>
      </div>
      {vm.projectsLoading ? (
        <Skeleton className="h-20 w-full rounded-2xl" />
      ) : vm.withoutGoal.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-4 text-[13px] text-fg-subtle">
          {vm.projects.length === 0 ? 'Henüz proje yok: aylık hedef bir projenin o ayki adımıdır. Projeler sayfasından bir tane aç.' : 'Her aktif projenin bu ay için bir hedefi var.'}
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {vm.withoutGoal.map(({ project, handle, carry }) => (
            <li key={project.id} className="neon-panel flex min-w-0 flex-col gap-2.5 p-4" style={projectVars(project.color)}>
              <Link to={projectPath(project.id)} className="flex items-center gap-2 hover:text-[var(--project)]">
                <span className="size-2.5 shrink-0 rounded-full bg-[var(--project)]" aria-hidden />
                <span className="min-w-0 truncate font-semibold text-fg">{project.title}</span>
                <HandleChip handle={handle} />
              </Link>
              {carry ? (
                <>
                  <p className="text-xs text-fg-muted">
                    <CalendarPlus className="mr-1 inline size-3.5 text-primary" aria-hidden />
                    {monthLabel(carry.monthDate)}: {carry.title} ({formatMinutes(carry.targetTotalMinutes)})
                  </p>
                  {vm.canPlan ? (
                    <Button size="sm" icon={Sparkles} loading={vm.planner.planning !== null} onClick={() => vm.planner.carryForward(carry, vm.monthDate)}>
                      {monthLabel(vm.monthDate).split(' ')[0]} için aynısı
                    </Button>
                  ) : null}
                </>
              ) : (
                <p className="text-xs text-fg-subtle">Bu ay için hedef koymak için yukarıdaki formu kullan ya da projenin odasına git.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
