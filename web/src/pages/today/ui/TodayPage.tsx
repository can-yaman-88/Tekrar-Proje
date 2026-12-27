import { ClaudeQuestionsCard } from '@entities/outside-ai';
import { useSetupGuide } from '@entities/setup-guide';
import { ConfidenceDialog } from '@entities/topic';
import { TaskCardSkeleton } from '@entities/task';
import { LmsInboxStrip } from '@features/lms-inbox';
import { MixedSetDialog } from '@features/mixed-set';
import { TaskAddDialog } from '@features/task-add';
import { GeneratePlanButton, PlanWeekButton } from '@features/weekly-plan';
import { paths, welcomePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Button, buttonStyles, Callout, Card, CardHeader, EmptyState, ErrorState, Page, ProgressBar } from '@shared/ui';
import { ExamCountdown } from '@widgets/exam-countdown';
import { TaskGroupFilter } from '@widgets/task-group-filter';
import { TaskSections } from '@widgets/task-sections';
import { ChevronDown, ChevronUp, Gauge, History, NotebookPen, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useTodayPage } from '../model/useTodayPage';
import { BacklogPanel } from './BacklogPanel';
import { ClaudeBoardLinkCard } from './ClaudeBoardLinkCard';
import { TodayCards } from './TodayCards';

export function TodayPage() {
  const vm = useTodayPage();
  const setup = useSetupGuide();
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

  const ratio = vm.header.total === 0 ? 0 : vm.header.done / vm.header.total;

  return (
    <Page
      title={vm.state.kind === 'loading' ? 'Bugün' : vm.header.headline}
      description={<span className="first-letter:uppercase">{vm.header.dateLabel}</span>}
      width="wide"
      actions={
        <>
          {vm.header.overdue > 0 ? (
            <Button variant="secondary" icon={History} onClick={vm.backlog.onOpen}>
              <span className="text-warning">{vm.header.overdue} geciken</span> ›
            </Button>
          ) : null}
          <Button variant="secondary" icon={Plus} onClick={() => setAddingTask(true)}>
            Görev ekle
          </Button>
          <Link to={paths.checkIn} className={buttonStyles({ variant: 'primary' })}>
            <NotebookPen className="size-4" aria-hidden />
            Günlük değerlendirme
          </Link>
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          {vm.header.total > 0 ? (
            <div className="flex items-center gap-3">
              <ProgressBar
                value={ratio}
                tone={ratio === 1 ? 'success' : 'primary'}
                label={`${vm.header.total} görevden ${vm.header.done} tanesi tamam`}
                className="h-2 flex-1"
              />
              <span className="shrink-0 text-sm text-fg-muted tabular-nums">
                {vm.header.done}/{vm.header.total} tamam
              </span>
            </div>
          ) : null}

          {/* The first run, left halfway: until there is a first plan, or the student closes it. */}
          {setup.shown && setup.progress?.next ? (
            <Callout
              tone="info"
              title="İlk haftanı kurmaya devam et"
              actions={
                <>
                  <Link to={welcomePath(setup.progress.next.id)} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
                    Kuruluma devam et
                  </Link>
                  <Button size="sm" variant="ghost" onClick={setup.close} disabled={setup.isSaving}>
                    Gösterme
                  </Button>
                </>
              }
            >
              <p>Sıradaki: {setup.progress.next.title}.</p>
            </Callout>
          ) : null}

          {vm.catchUp ? (
            <Callout
              tone="info"
              title={vm.catchUp.title}
              actions={
                <Link to={paths.checkIn} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
                  Değerlendirme yaz
                </Link>
              }
            >
              <p>{vm.catchUp.message}</p>
            </Callout>
          ) : null}

          {vm.deadlinePressure ? (
            <Callout
              tone="warning"
              role="alert"
              title="Teslim uyarısı"
              actions={
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={vm.deadlinePressure.isExpanded ? ChevronUp : ChevronDown}
                    aria-expanded={vm.deadlinePressure.isExpanded}
                    onClick={vm.deadlinePressure.onToggle}
                  >
                    {vm.deadlinePressure.isExpanded ? 'Gizle' : 'Göster'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={vm.deadlinePressure.onHideForToday}>
                    Bugün için kapat
                  </Button>
                </>
              }
            >
              {vm.deadlinePressure.isExpanded ? <p>{vm.deadlinePressure.message}</p> : null}
            </Callout>
          ) : null}

          {vm.staleWarning ? (
            <Callout tone="danger" role="alert" title={vm.staleWarning.title}>
              <p>{vm.staleWarning.message} Gösterilen liste son başarılı yüklemeden.</p>
            </Callout>
          ) : null}

          {/* Okuldan gelenler: suggestions only, applied when the student ticks them. */}
          <LmsInboxStrip />

          <ClaudeQuestionsCard />

          <TodayCards />

          <TaskGroupFilter value={vm.filter.value} counts={vm.filter.counts} onChange={vm.filter.onChange} />

          {vm.state.kind === 'loading' ? (
            <div className="space-y-2" aria-busy>
              <TaskCardSkeleton />
              <TaskCardSkeleton />
              <TaskCardSkeleton />
            </div>
          ) : vm.list.isEmpty ? (
            <Card>
              {vm.list.isFiltered ? (
                <EmptyState
                  icon={Sparkles}
                  title="Bu etikette bugün iş yok"
                  message="Başka bir etikete bak ya da “Tümü”ne dön."
                  action={{ label: 'Tümünü göster', onClick: () => vm.filter.onChange('all') }}
                />
              ) : (
                <div className="pb-8">
                  <EmptyState
                    icon={Sparkles}
                    title="Planın boş"
                    message="Tek düğmeyle haftanı planla: konuların günlerine dağılır, önce ne ekleneceğini görürsün."
                  />
                  <div className="flex flex-wrap justify-center gap-2">
                    <PlanWeekButton />
                    <GeneratePlanButton />
                  </div>
                </div>
              )}
            </Card>
          ) : (
            <TaskSections sections={vm.list.sections} onToggle={vm.list.onToggle} pendingId={vm.list.pendingId} />
          )}
        </div>

        <aside className="space-y-5" aria-label="Günün özeti">
          {vm.load ? (
            <Card>
              <CardHeader
                icon={Gauge}
                title="Bugünün yükü"
                description={
                  vm.load.isClosedDay
                    ? 'Bugün çalışma günün değil; planlar bu güne iş koymaz.'
                    : 'Günlük bütçen, ders saatlerin düşülerek; ödev payları dahil.'
                }
              />
              <div className="space-y-2 px-5 pb-5">
                <ProgressBar
                  value={vm.load.ratio}
                  tone={vm.load.isOver ? 'warning' : 'primary'}
                  label="Bugünün bütçesinin dolu kısmı"
                />
                <div className="flex justify-between text-[13px]">
                  <span className="text-fg-muted">
                    {vm.load.bookedLabel} / {vm.load.budgetLabel}
                  </span>
                  <span className={cn('font-medium', vm.load.isOver ? 'text-warning' : 'text-fg')}>
                    {vm.load.freeLabel}
                  </span>
                </div>
              </div>
            </Card>
          ) : null}
          <ExamCountdown exams={vm.exams.exams} loading={vm.exams.loading} />
          <ClaudeBoardLinkCard />
        </aside>
      </div>

      {addingTask ? <TaskAddDialog onClose={() => setAddingTask(false)} /> : null}
      <ConfidenceDialog {...vm.rating} />
      <MixedSetDialog controller={vm.mixedSet} />
      {vm.backlog.open ? (
        <BacklogPanel capacityByWeekday={vm.backlog.capacityByWeekday} onClose={vm.backlog.onClose} />
      ) : null}
    </Page>
  );
}
