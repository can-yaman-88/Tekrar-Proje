import { TaskCard, TaskCardSkeleton } from '@entities/task';
import { taskPath } from '@shared/config';
import { Button, Card, EmptyState, ErrorState } from '@shared/ui';
import { CheckCheck } from 'lucide-react';
import { useFinishedTab } from '../model/useFinishedTab';

export function FinishedTab() {
  const vm = useFinishedTab();

  if (vm.error) {
    return <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />;
  }
  return (
    <div className="space-y-6">
      {vm.stats ? (
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: 'tamamlandı', value: vm.stats.completed, tone: 'text-success' },
            { label: 'takıldım', value: vm.stats.failed, tone: 'text-danger' },
            { label: 'atlandı', value: vm.stats.skipped, tone: 'text-fg' },
          ].map((stat) => (
            <Card key={stat.label} className="px-4 py-3 text-center">
              <p className={`text-2xl font-semibold tabular-nums ${stat.tone}`}>{stat.value}</p>
              <p className="text-xs text-fg-muted">{stat.label}</p>
            </Card>
          ))}
        </div>
      ) : null}

      {vm.isLoading ? (
        <div className="space-y-2">
          <TaskCardSkeleton />
          <TaskCardSkeleton />
        </div>
      ) : vm.sections.length === 0 ? (
        <Card>
          <EmptyState icon={CheckCheck} title="Henüz biten görev yok" message="Bir görevi tamamladığında burada geçmişini görürsün." />
        </Card>
      ) : (
        <>
          {vm.sections.map((section) => (
            <section key={section.key} aria-label={section.title}>
              <header className="mb-2 flex items-baseline justify-between">
                <h2 className="text-sm font-semibold text-fg first-letter:uppercase">{section.title}</h2>
                <span className="text-xs text-fg-muted tabular-nums">{section.cards.length}</span>
              </header>
              <ul className="space-y-2">
                {section.cards.map((card) => (
                  <li key={card.id}>
                    <TaskCard model={card} to={taskPath(card.id)} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className="flex justify-center">
            {vm.hasMore ? (
              <Button variant="secondary" loading={vm.isLoadingMore} onClick={vm.loadMore}>
                Daha eskileri yükle
              </Button>
            ) : (
              <p className="text-xs text-fg-subtle">Hepsi bu kadar.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
