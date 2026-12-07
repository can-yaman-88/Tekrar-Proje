import { masGoalsReady, masTablesReady, useEnsureMasRoutines, useMasGoals, useMasProjects, type MasProject, type MasTask } from '@entities/mas';
import { MasProjectDialog } from '@features/mas-project-editor';
import { MasTaskDialog, type MasTaskDefaults } from '@features/mas-task-form';
import { paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatLongDate, useToday } from '@shared/lib/date';
import { Button, Callout } from '@shared/ui';
import { CalendarRange, Plus, Target, Zap, type LucideIcon } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation } from 'react-router';
import { goalMonths, handlesOf, milestoneOptions, projectHandles } from '../model/mas-plan';
import type { MasShell } from '../model/useMasShell';

type TaskDialogState = { open: false } | { open: true; task: MasTask | null; defaults: MasTaskDefaults };
type ProjectDialogState = { open: false } | { open: true; project: MasProject | null };

const TABS: { to: string; end: boolean; icon: LucideIcon; label: string; short: string }[] = [
  { to: paths.mas, end: true, icon: Zap, label: 'Günlük Kokpit', short: 'Günlük' },
  { to: paths.masWeekly, end: false, icon: CalendarRange, label: 'Haftalık Plan & İlerleyiş', short: 'Haftalık' },
  { to: paths.masMonthly, end: false, icon: Target, label: 'Aylık Hedefler & Genel Durum', short: 'Aylık' },
];

/**
 * MAS — Merkezi Asistan Sistemi: side projects, everyday jobs and monthly goals
 * cut into weekly milestones (the Gmail radar moved to Radar), apart from the study
 * screens but aware of them. Three views under one header: today, the week,
 * the month. Green neon when the app wears the neon skin.
 */
export function MasLayout() {
  const today = useToday();
  // Routines write their days, so the cockpit's lists hold them too.
  useEnsureMasRoutines();
  const projects = useMasProjects();
  const months = goalMonths(today);
  const goals = useMasGoals(months.from, months.to);
  const [taskDialog, setTaskDialog] = useState<TaskDialogState>({ open: false });
  const [projectDialog, setProjectDialog] = useState<ProjectDialogState>({ open: false });

  const projectList = useMemo(() => projects.data ?? [], [projects.data]);
  const handles = useMemo(() => handlesOf(goals.data ?? [], today), [goals.data, today]);
  const options = useMemo(() => milestoneOptions(goals.data ?? [], today, handles), [goals.data, handles, today]);
  const pHandles = useMemo(() => projectHandles(projectList), [projectList]);

  const openTask = useCallback((task: MasTask | null, defaults: MasTaskDefaults = {}) => setTaskDialog({ open: true, task, defaults }), []);
  const openProject = useCallback((project: MasProject | null) => setProjectDialog({ open: true, project }), []);
  const shell = useMemo<MasShell>(
    () => ({ openTask, openProject, milestoneOptions: options, handles, projectHandles: pHandles }),
    [handles, openProject, openTask, options, pHandles],
  );

  // Google still sends the student back to /mas (the address registered with
  // the OAuth client); state prefixed with "gcal:" belongs to Google Calendar
  // on Settings, while Gmail radar callbacks go to the Radar page.
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  if (search.has('state') && (search.has('code') || search.has('error'))) {
    const state = search.get('state') ?? '';
    const target = state.startsWith('gcal:')
      ? `${paths.settings}${location.search}#google-takvim`
      : `${paths.radar}${location.search}`;
    return <Navigate to={target} replace />;
  }

  return (
    <div>
      <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <p className="font-mono text-xs tracking-[0.3em] text-fg-subtle uppercase">Merkezi Asistan Sistemi</p>
            <h1 className="font-mono text-3xl font-bold tracking-tight">
              <span className="neon-text">MAS</span>
              <span className="text-fg-subtle">_</span>
              <span className="neon-blink text-primary" aria-hidden>
                ▍
              </span>
            </h1>
            <p className="text-sm text-fg-muted first-letter:uppercase">
              {formatLongDate(today)} · günlük işler, haftalık plan, aylık hedefler
            </p>
          </div>
          <Button icon={Plus} onClick={() => openTask(null)}>
            Görev
          </Button>
        </header>

        <nav aria-label="MAS görünümleri" className="neon-panel -mt-2 flex gap-1 overflow-x-auto p-1 [scrollbar-width:none]">
          {TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                cn(
                  'inline-flex h-10 min-w-0 flex-1 shrink-0 items-center justify-center gap-2 rounded-xl px-3 font-mono text-[13px] font-medium whitespace-nowrap transition-colors',
                  isActive ? 'bg-primary-muted text-primary neon-ring' : 'text-fg-muted hover:bg-surface-hover hover:text-fg',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <tab.icon className={cn('size-4 shrink-0', isActive ? 'text-primary' : 'text-fg-subtle')} aria-hidden />
                  <span className="hidden sm:inline">{tab.label}</span>
                  <span className="sm:hidden">{tab.short}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {masTablesReady() === false ? (
          <Callout tone="warning" title="Veritabanı güncellemesi gerekiyor">
            MAS tabloları bu veritabanında henüz yok. `npx supabase db push` çalıştırıp sayfayı yenile.
          </Callout>
        ) : masGoalsReady() === false ? (
          <Callout tone="warning" title="Aylık hedefler için veritabanı güncellemesi gerekiyor">
            Aylık hedef ve haftalık kilometre taşı tabloları henüz yok. `npx supabase db push` çalıştırıp sayfayı yenile; görevler bu arada çalışmaya devam eder.
          </Callout>
        ) : null}

        <Outlet context={shell} />
      </div>

      <MasTaskDialog
        open={taskDialog.open}
        onClose={() => setTaskDialog({ open: false })}
        projects={projectList}
        task={taskDialog.open ? taskDialog.task : null}
        milestones={options}
        defaults={taskDialog.open ? taskDialog.defaults : {}}
      />
      <MasProjectDialog
        open={projectDialog.open}
        onClose={() => setProjectDialog({ open: false })}
        project={projectDialog.open ? projectDialog.project : null}
        projects={projectList}
      />
    </div>
  );
}
