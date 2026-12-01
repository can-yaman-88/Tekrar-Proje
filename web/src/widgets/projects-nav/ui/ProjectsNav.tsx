import { paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { CalendarCheck, FolderKanban, Rocket, type LucideIcon } from 'lucide-react';
import { Link, NavLink } from 'react-router';

const TABS: { to: string; icon: LucideIcon; label: string; hint: string }[] = [
  { to: paths.projectsDay, icon: CalendarCheck, label: 'Günüm', hint: 'günlük planlayıcı' },
  { to: paths.projects, icon: FolderKanban, label: 'Projeler', hint: 'üretim atölyesi' },
];

/** Projeler's two faces: the day planner (Günüm) and the workshop of projects. */
export function ProjectsNav() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <nav aria-label="Projeler görünümleri" className="neon-panel flex min-w-0 flex-1 gap-1 p-1 sm:flex-none">
        {TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end
            className={({ isActive }) =>
              cn(
                'inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl px-4 font-mono text-[13px] font-medium whitespace-nowrap transition-colors sm:flex-none',
                isActive ? 'bg-primary-muted text-primary neon-ring' : 'text-fg-muted hover:bg-surface-hover hover:text-fg',
              )
            }
          >
            <tab.icon className="size-4 shrink-0" aria-hidden />
            {tab.label}
            <span className="hidden text-xs text-fg-subtle lg:inline">· {tab.hint}</span>
          </NavLink>
        ))}
      </nav>
      <Link
        to={paths.mas}
        className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm text-fg-muted hover:border-primary hover:text-primary"
      >
        <Rocket className="size-4" aria-hidden /> MAS kokpiti
      </Link>
    </div>
  );
}
