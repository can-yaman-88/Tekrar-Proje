import { monthLabel } from '@domain/mas-goals';
import { NewGoalForm } from '@features/mas-goal-planner';
import { describeError } from '@shared/lib/errors';
import { EmptyState, ErrorState, Skeleton } from '@shared/ui';
import { Target } from 'lucide-react';
import { useMasMonthly } from '../../model/useMasMonthly';
import { GoalCardView } from './GoalCardView';
import { MonthOverviewPanel } from './MonthOverviewPanel';
import { ProjectsPanel } from './ProjectsPanel';

/** MAS · Aylık — strategy: the month's standing, its goals cut into four weeks, the side projects. */
export function MasMonthlyView() {
  const vm = useMasMonthly();
  if (vm.error) {
    return <ErrorState title="MAS yüklenemedi" message={describeError(vm.error).message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />;
  }
  return (
    <div className="space-y-6">
      <MonthOverviewPanel vm={vm} />

      <section aria-labelledby="mas-goals-title" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Target className="size-[18px] text-primary" aria-hidden />
          <h2 id="mas-goals-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
            Projelerin bu ayki hedefleri · 4 haftalık kırılım
          </h2>
          {vm.archivedCount > 0 ? (
            <button type="button" onClick={vm.toggleArchived} className="ml-auto text-xs text-fg-muted hover:text-primary">
              {vm.showArchived ? 'Arşivdekileri gizle' : `Arşivde ${vm.archivedCount} hedef`}
            </button>
          ) : null}
        </div>
        {vm.canPlan && vm.projects.some((project) => project.status !== 'completed') ? (
          <NewGoalForm key={vm.monthDate} planner={vm.planner} projects={vm.projects} monthDate={vm.monthDate} projectHandles={vm.shell.projectHandles} />
        ) : vm.canPlan ? (
          <p className="text-[13px] text-fg-subtle">Aylık hedef bir projenin o ayki adımıdır: önce Projeler sayfasından bir proje aç.</p>
        ) : (
          <p className="text-[13px] text-fg-subtle">{monthLabel(vm.monthDate)} bitti; yeni hedef bu ay ya da ileriki aylar için konur.</p>
        )}
        {vm.isLoading ? (
          <Skeleton className="h-48 w-full rounded-2xl" />
        ) : vm.cards.length === 0 ? (
          <EmptyState
            icon={Target}
            title={`${monthLabel(vm.monthDate)} için hedef yok`}
            message="Bir projeye hedef yaz; ay, sınav haftaları gözetilerek dört haftaya bölünür. Okuma ve spor gibi süren projelerde geçen ayın hedefi aşağıda tek tıkla devreder."
          />
        ) : (
          <ul className="space-y-4">
            {vm.cards.map((card) => (
              <GoalCardView key={card.goal.id} card={card} vm={vm} />
            ))}
          </ul>
        )}
      </section>

      <ProjectsPanel vm={vm} />
    </div>
  );
}
