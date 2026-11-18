import { projectVars } from '@entities/mas';
import { projectPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatMinutes, formatShortDate } from '@shared/lib/date';
import { AlarmClock, CalendarPlus, Clock, MapPin, Snowflake, Target } from 'lucide-react';
import { Link } from 'react-router';
import type { ProjectCard } from '../model/projects';

/** One project: the anchor, this month's goal and week, the time it took — the whole card opens its room. */
export function ProjectCardView({ card }: { card: ProjectCard }) {
  const { project, month, stats } = card;
  const paused = project.status === 'paused';
  return (
    <li>
      <Link
        to={projectPath(project.id)}
        style={projectVars(project.color)}
        className={cn(
          'neon-panel group flex h-full min-w-0 flex-col gap-3 p-4 transition-colors hover:border-[var(--project)]',
          project.status === 'completed' && 'opacity-75',
        )}
      >
        <div className="flex items-center gap-2">
          <span className="size-2.5 shrink-0 rounded-full bg-[var(--project)] neon:shadow-[0_0_10px_var(--project)]" aria-hidden />
          <span className="min-w-0 truncate font-semibold text-fg group-hover:text-[var(--project)]">{project.title}</span>
          {card.handle ? (
            <span className="inline-flex h-5 items-center rounded-md border border-primary/40 px-1.5 font-mono text-[11px] font-semibold text-primary">
              {card.handle}
            </span>
          ) : null}
          {paused ? (
            <span className={cn('ml-auto inline-flex shrink-0 items-center gap-1 text-[11px]', card.wakeDue ? 'text-warning' : 'text-fg-muted')}>
              {card.wakeDue ? <AlarmClock className="size-3.5" aria-hidden /> : <Snowflake className="size-3.5" aria-hidden />}
              {card.wakeDue ? 'uyanma zamanı' : project.pausedUntil ? `${formatShortDate(project.pausedUntil)}'e kadar` : 'uykuda'}
            </span>
          ) : null}
        </div>

        <p className={cn('flex gap-2 font-mono text-[13px] leading-snug', project.anchorLast ? 'text-fg' : 'text-fg-subtle italic')}>
          <MapPin className="mt-0.5 size-3.5 shrink-0 text-[var(--project)]" aria-hidden />
          <span className="line-clamp-2">{project.anchorLast ?? 'Son durum notu yok.'}</span>
        </p>

        <div className="space-y-1.5 rounded-xl border border-border bg-background/50 p-2.5">
          {month ? (
            <>
              <p className="flex items-center gap-1.5 text-xs text-fg-muted">
                <Target className="size-3.5 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 truncate text-fg">{month.goal.title}</span>
                <span className="ml-auto font-mono text-fg tabular-nums">%{month.progress.percent}</span>
              </p>
              <span className="block h-1.5 overflow-hidden rounded-full bg-background" aria-hidden>
                <span className="block h-full rounded-full bg-[var(--project)]" style={{ width: `${month.progress.percent}%` }} />
              </span>
              <p className="truncate text-[11px] text-fg-subtle">
                {month.current ? `Bu hafta: ${month.current.milestone.title}` : month.weeks.length === 0 ? 'Haftalara bölünmedi' : 'Bu hafta kilometre taşı yok'}
              </p>
            </>
          ) : card.carry ? (
            <p className="flex items-center gap-1.5 text-xs text-primary">
              <CalendarPlus className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 truncate">
                Geçen ay: {card.carry.title} · bu ayı planla
              </span>
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-fg-subtle">
              <Target className="size-3.5 shrink-0" aria-hidden /> Bu ay için hedef yok
            </p>
          )}
        </div>

        <div className="mt-auto space-y-1">
          <p className="flex items-center gap-1.5 font-mono text-xs text-fg tabular-nums">
            <Clock className="size-3.5 shrink-0 text-fg-subtle" aria-hidden />
            Bu hafta {formatMinutes(card.weekMinutes)} · Toplam {formatMinutes(card.totalMinutes)}
          </p>
          <p className="font-mono text-[11px] text-fg-subtle tabular-nums">
            {stats.openCount} açık · {stats.poolCount} havuzda · {stats.pageCount} sayfa
            {card.lastWorked ? ` · son çalışma ${card.lastWorked}` : ''}
          </p>
        </div>
      </Link>
    </li>
  );
}
