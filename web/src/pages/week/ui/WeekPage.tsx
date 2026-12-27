import { ConfidenceDialog } from '@entities/topic';
import { MixedSetDialog } from '@features/mixed-set';
import { TaskAddDialog } from '@features/task-add';
import { GeneratePlanButton, PlanWeekButton, WeekPlanDialog } from '@features/weekly-plan';
import { paths } from '@shared/config';
import { Button, buttonStyles, ErrorState, IconButton, Page, ProgressBar, SegmentedControl, type SegmentOption } from '@shared/ui';
import { TaskGroupFilter } from '@widgets/task-group-filter';
import { BarChart3, ChevronLeft, ChevronRight, Columns3, List, Plus, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useWeekPage, type WeekView } from '../model/useWeekPage';
import { WeekShapePanel } from './WeekShapePanel';
import { WeekBoardView, WeekListView } from './WeekViews';

const VIEWS: readonly SegmentOption<WeekView>[] = [
  { value: 'board', label: 'Pano', icon: Columns3 },
  { value: 'list', label: 'Liste', icon: List },
];

export function WeekPage() {
  const vm = useWeekPage();
  const [shapeOpen, setShapeOpen] = useState(false);
  const [addingTask, setAddingTask] = useState(false);
  const [params, setParams] = useSearchParams();
  const viewProps = { days: vm.days, weekStart: vm.weekStart, isLoading: vm.isLoading, onToggle: vm.onToggle, pendingId: vm.pendingId, onSetBudget: vm.onSetBudget, budgetPending: vm.budgetPending };

  return (
    <Page
      title={vm.header.offsetLabel}
      description={vm.header.rangeLabel}
      width="full"
      actions={
        <div className="flex items-center gap-1">
          {vm.header.isCurrentWeek ? null : (
            <Button variant="ghost" size="sm" onClick={vm.header.onThisWeek}>
              Bu hafta
            </Button>
          )}
          <IconButton icon={ChevronLeft} label="Önceki hafta" disabled={!vm.header.canGoBack} onClick={vm.header.onPrevious} />
          <IconButton icon={ChevronRight} label="Sonraki hafta" disabled={!vm.header.canGoForward} onClick={vm.header.onNext} />
        </div>
      }
    >
      {vm.error ? (
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {vm.planWeek ? (
              <PlanWeekButton key={vm.planWeek} week={vm.planWeek} label={vm.planWeek === 'next' ? 'Gelecek haftayı planla' : 'Bu haftayı planla'} />
            ) : null}
            {vm.canShape ? (
              <Button variant="secondary" icon={Wand2} onClick={() => setShapeOpen(true)}>
                Haftayı düzenle
              </Button>
            ) : null}
            <Button variant="ghost" icon={Plus} onClick={() => setAddingTask(true)}>
              Görev ekle
            </Button>
            {vm.planWeek ? <GeneratePlanButton week={vm.planWeek} /> : null}
            <Link to={paths.weeklySummary} className={buttonStyles({ variant: 'ghost' })}>
              <BarChart3 className="size-4" aria-hidden />
              Haftalık özet
            </Link>
            {/* A phone has room for the list only. */}
            <SegmentedControl label="Görünüm" options={VIEWS} value={vm.view.value} onChange={vm.view.onChange} className="ml-auto max-lg:hidden" />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <TaskGroupFilter value={vm.filter.value} counts={vm.filter.counts} onChange={vm.filter.onChange} />
            {vm.isLoading || vm.isEmpty ? null : (
              <div className="flex min-w-48 items-center gap-2.5">
                <ProgressBar value={vm.header.progress} tone="success" label="Haftanın ilerlemesi" className="w-24" />
                <p className="text-sm whitespace-nowrap text-fg-muted">{vm.header.progressLabel}</p>
              </div>
            )}
          </div>

          {!vm.isLoading && vm.isEmpty ? (
            <p className="rounded-xl border border-dashed border-border-strong px-4 py-3 text-sm text-fg-muted">
              Bu haftada görev yok. Haftayı planlayınca görevler günlerine yerleşir.
            </p>
          ) : null}

          {vm.view.value === 'board' ? (
            <>
              <WeekBoardView {...viewProps} className="max-lg:hidden" />
              <WeekListView {...viewProps} className="lg:hidden" />
            </>
          ) : (
            <WeekListView {...viewProps} />
          )}
        </div>
      )}
      {params.has('planla') ? <WeekPlanDialog onClose={() => setParams({}, { replace: true })} /> : null}
      {addingTask ? <TaskAddDialog onClose={() => setAddingTask(false)} /> : null}
      <ConfidenceDialog {...vm.rating} />
      <MixedSetDialog controller={vm.mixedSet} />
      {shapeOpen ? <WeekShapePanel weekStart={vm.weekStart} onClose={() => setShapeOpen(false)} /> : null}
    </Page>
  );
}
