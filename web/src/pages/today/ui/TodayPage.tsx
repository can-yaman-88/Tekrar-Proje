import { ConfidenceDialog } from '@entities/topic';
import { TaskCardSkeleton } from '@entities/task';
import { MixedSetDialog } from '@features/mixed-set';
import { TaskAddDialog } from '@features/task-add';
import { GeneratePlanButton, PlanWeekButton } from '@features/weekly-plan';
import { Button, Card, EmptyState, ErrorState, Page, ProgressBar } from '@shared/ui';
import { CalendarDays, PartyPopper, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTodayPage } from '../model/useTodayPage';
import { BacklogPanel } from './BacklogPanel';
import { JobList } from './JobList';
import { NextCardsCard, NextJobCard } from './NextJobCard';
import { NoticeStrip } from './NoticeStrip';
import { ClockCard, CloseDayCard, UpcomingCard, UpcomingSkeleton } from './TodayAside';

/**
 * "Şimdi ne yapacağım?": how far the day is, the next job with its one big
 * button, then the rest as a plain list. The nearest exam or hand-in, the
 * clock and "Günü kapat" stand in a second column on a wide screen and under
 * the list on a phone.
 */
export function TodayPage() {
  const vm = useTodayPage();
  const [addingTask, setAddingTask] = useState(false);

  if (vm.state.kind === 'error') {
    return (
      <Page title="Bugün">
        <ErrorState
          title={vm.state.error.title}
          message={vm.state.error.message}
          action={vm.state.error.canRetry ? { label: 'Tekrar dene', onClick: vm.retry } : undefined}
        />
      </Page>
    );
  }

  const isLoading = vm.state.kind === 'loading';
  const { next, list, cards } = vm;
  const cardsAreNext = !next && cards.count > 0;
  const hasWork = next !== null || cardsAreNext;
  const isEmpty = !isLoading && !hasWork && vm.header.total === 0 && list.done.length === 0;

  return (
    <Page
      title={vm.header.dateLabel}
      actions={
        <Button variant="secondary" icon={Plus} onClick={() => setAddingTask(true)}>
          Görev ekle
        </Button>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          {vm.header.total > 0 ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <ProgressBar
                value={vm.header.done / vm.header.total}
                tone="primary"
                label={`${vm.header.total} görevden ${vm.header.done} tanesi tamam`}
                className="h-2 min-w-40 flex-1"
              />
              <p className="text-sm text-fg-muted tabular-nums">{vm.header.progressLabel}</p>
            </div>
          ) : null}

          <NoticeStrip notices={vm.notices} onRetry={vm.retry} onOpenBacklog={vm.backlog.onOpen} />

          {isLoading ? (
            <div className="space-y-3" aria-busy>
              <TaskCardSkeleton />
              <TaskCardSkeleton />
              <TaskCardSkeleton />
            </div>
          ) : next?.task ? (
            // A new job starts with its own clock and its own picked step.
            <NextJobCard key={next.card.id} card={next.card} task={next.task} onToggle={list.onToggle} isPending={list.pendingId === next.card.id} />
          ) : cardsAreNext ? (
            <NextCardsCard cards={cards} />
          ) : isEmpty ? (
            <Card className="pb-8">
              <EmptyState
                icon={CalendarDays}
                title="Bugün için iş yok"
                message="Haftanı planla: konuların günlerine dağılır, önce ne ekleneceğini görürsün."
              />
              <div className="flex flex-wrap justify-center gap-2">
                <PlanWeekButton />
                <GeneratePlanButton />
              </div>
            </Card>
          ) : (
            <Card>
              <EmptyState icon={PartyPopper} title="Bugünün işleri bitti" message="Günü kapatırsan yarının planı bugüne göre düzelir." />
            </Card>
          )}

          {isLoading ? null : <JobList list={list} filter={vm.filter} cards={cards} cardsAreNext={cardsAreNext} />}
        </div>

        <aside className="space-y-3" aria-label="Yaklaşanlar ve günün sonu">
          {isLoading ? <UpcomingSkeleton /> : <UpcomingCard items={vm.upcoming} />}
          <ClockCard minutesToday={vm.clock.minutesToday} running={vm.clock.running} />
          <CloseDayCard isClosed={vm.isDayClosed} isMain={!isLoading && !hasWork && !isEmpty} />
        </aside>
      </div>

      {addingTask ? <TaskAddDialog onClose={() => setAddingTask(false)} /> : null}
      <ConfidenceDialog {...vm.rating} />
      <MixedSetDialog controller={vm.mixedSet} />
      {vm.backlog.open ? <BacklogPanel capacityByWeekday={vm.backlog.capacityByWeekday} onClose={vm.backlog.onClose} /> : null}
    </Page>
  );
}
