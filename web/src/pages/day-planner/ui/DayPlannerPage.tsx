import { type MasTask } from '@entities/mas';
import { MasTaskDialog, type MasTaskDefaults } from '@features/mas-task-form';
import { paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatLongDate, formatMinutes } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { Button, Callout, EmptyState, ErrorState, ProgressBar, SegmentedControl, Skeleton } from '@shared/ui';
import { ProjectsNav } from '@widgets/projects-nav';
import { BookOpen, CalendarCheck, CalendarClock, GraduationCap, List, Plus, Target } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { type DayPlannerModel, useDayPlanner } from '../model/useDayPlanner';
import { DayTaskItem } from './DayTaskItem';
import { DayTimeline } from './DayTimeline';
import { QuickCapture } from './QuickCapture';
import { SideColumn } from './SideColumn';
import { WeekStrip } from './WeekStrip';

type DialogState = { open: false } | { open: true; task: MasTask | null; defaults: MasTaskDefaults };
type Layout = 'list' | 'timeline';

const VIEW_KEY = 'tekrar.day-view';

function readLayout(): Layout {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'timeline' ? 'timeline' : 'list';
  } catch {
    return 'list';
  }
}

/**
 * Günüm — Projeler as a day planner: the day's MAS tasks (everyday jobs and
 * project work) on a list or a timeline, quick add, the week around it, the
 * inbox, routines, the day's focus and "Günü kapat". The workshop of projects
 * is the other tab, unchanged.
 */
export function DayPlannerPage() {
  const vm = useDayPlanner();
  const [dialog, setDialog] = useState<DialogState>({ open: false });
  const [layout, setLayout] = useState<Layout>(readLayout);
  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_KEY, layout);
    } catch {
      // A private window keeps the choice for this visit only.
    }
  }, [layout]);

  const edit = (task: MasTask) => setDialog({ open: true, task, defaults: {} });
  const add = (defaults: MasTaskDefaults = {}) => setDialog({ open: true, task: null, defaults: { scheduledDate: vm.day, ...defaults } });

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <p className="font-mono text-xs tracking-[0.3em] text-fg-subtle uppercase">MAS · Günlük planlayıcı</p>
          <h1 className="font-mono text-3xl font-bold tracking-tight">
            <span className="neon-text">Günüm</span>
            <span className="text-fg-subtle">_</span>
          </h1>
          <p className="text-sm text-fg-muted first-letter:uppercase">
            {formatLongDate(vm.day)}
            {vm.isToday ? ' · bugün' : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!vm.isToday ? (
            <Button variant="ghost" icon={CalendarCheck} onClick={() => vm.goTo(vm.today)}>
              Bugün
            </Button>
          ) : null}
          <Button icon={Plus} onClick={() => add()}>
            Görev
          </Button>
        </div>
      </header>

      <ProjectsNav />

      {vm.plannerMissing ? (
        <Callout tone="warning" title="Veritabanı güncellemesi gerekiyor">
          Saatler, rutinler ve gün planı için `npx supabase db push` çalıştırıp sayfayı yenile. Görevler bu arada çalışır.
        </Callout>
      ) : null}

      <WeekStrip vm={vm} />

      {vm.error ? (
        <ErrorState title="Günüm yüklenemedi" message={describeError(vm.error).message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]">
          <div className="min-w-0 space-y-4">
            <Intention key={`${vm.day}:${vm.plansReady}`} vm={vm} />
            <QuickCapture vm={vm} />
            <DaySummary vm={vm} />
            <section className="neon-panel min-w-0">
              <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
                <CalendarClock className="size-[18px] text-primary" aria-hidden />
                <h2 className="font-mono text-sm font-semibold tracking-wide uppercase">Günün planı</h2>
                <SegmentedControl<Layout>
                  label="Görünüm"
                  className="ml-auto"
                  value={layout}
                  onChange={setLayout}
                  options={[
                    { value: 'list', label: 'Liste', icon: List },
                    { value: 'timeline', label: 'Zaman çizelgesi', icon: CalendarClock },
                  ]}
                />
              </header>
              {vm.isLoading ? (
                <div className="space-y-2 p-4">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : layout === 'timeline' ? (
                <div className="space-y-3 p-3">
                  {vm.view.untimed.length > 0 ? (
                    <div>
                      <h3 className="px-1 font-mono text-xs tracking-wider text-fg-subtle uppercase">Saatsiz · {vm.view.untimed.length}</h3>
                      <ul className="divide-y divide-border">
                        {vm.view.untimed.map((task) => (
                          <li key={task.id}>
                            <DayTaskItem vm={vm} task={task} onEdit={edit} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  <DayTimeline vm={vm} onEdit={edit} onNewAt={(startTime) => add({ startTime })} />
                </div>
              ) : vm.view.tasks.length === 0 ? (
                <EmptyState
                  icon={CalendarCheck}
                  title={vm.isToday ? 'Bugün için plan yok' : 'Bu gün boş'}
                  message="Yukarıya bir iş yaz ve Enter'a bas; saat için 18:30, süre için 45dk ekle. Her gün yaptığın işler için bir rutin aç."
                  className="py-10"
                />
              ) : (
                <ul className="divide-y divide-border px-1 py-1">
                  {vm.view.tasks.map((task) => (
                    <li key={task.id}>
                      <DayTaskItem vm={vm} task={task} onEdit={edit} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <SideColumn vm={vm} onEdit={edit} />
        </div>
      )}

      <MasTaskDialog
        open={dialog.open}
        onClose={() => setDialog({ open: false })}
        projects={vm.projects}
        task={dialog.open ? dialog.task : null}
        defaults={dialog.open ? dialog.defaults : {}}
        pages={vm.pages}
      />
    </div>
  );
}

/** Günün odağı: one sentence on what would make the day a good one. */
function Intention({ vm }: { vm: DayPlannerModel }) {
  // Mounted again for another day and once the day's words are read (the key above).
  const [text, setText] = useState(vm.plan?.intention ?? '');
  const save = () => {
    if (text.trim() !== (vm.plan?.intention ?? '')) vm.saveWords({ intention: text.trim() || null });
  };
  return (
    <label className="neon-panel flex items-center gap-2.5 px-4 py-3">
      <Target className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="sr-only">Günün odağı</span>
      <input
        value={text}
        maxLength={500}
        onChange={(event) => setText(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            save();
            event.currentTarget.blur();
          }
        }}
        placeholder="Günün odağı: bugünü iyi bir gün yapacak tek şey…"
        className="h-8 min-w-0 flex-1 bg-transparent text-sm font-medium text-fg placeholder:font-normal placeholder:text-fg-subtle focus-visible:outline-none"
      />
    </label>
  );
}

/** How far the day is, and the study side of it (read only). */
function DaySummary({ vm }: { vm: DayPlannerModel }) {
  const { load } = vm.view;
  const share = load.plannedMinutes > 0 ? load.doneMinutes / load.plannedMinutes : 0;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="neon-panel space-y-2 px-4 py-3">
        <p className="flex items-baseline justify-between gap-2 text-sm">
          <span className="font-medium text-fg">
            {load.done}/{load.count} iş
          </span>
          <span className={cn('font-mono text-xs text-fg-muted tabular-nums')}>
            {formatMinutes(load.doneMinutes)} / {formatMinutes(load.plannedMinutes)}
            {load.timedMinutes > 0 ? ` · ${formatMinutes(load.timedMinutes)} saatli` : ''}
          </span>
        </p>
        <ProgressBar value={share} label="Günün ilerleyişi" />
      </div>
      <Link
        to={vm.isToday ? paths.home : paths.week}
        className="neon-panel flex items-center gap-3 px-4 py-3 text-sm transition-colors hover:border-primary"
      >
        <BookOpen className="size-4 shrink-0 text-fg-subtle" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-fg">Çalışma tarafı</span>
          <span className="block truncate text-xs text-fg-muted">
            {vm.studyLoading
              ? '…'
              : vm.study.count === 0
                ? 'Bu gün ders işi yok'
                : `${vm.study.done}/${vm.study.count} ders işi · ${formatMinutes(vm.study.minutes)}`}
          </span>
        </span>
        {vm.exams.length > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">
            <GraduationCap className="size-3.5" aria-hidden /> {vm.exams.length} sınav
          </span>
        ) : null}
      </Link>
    </div>
  );
}
