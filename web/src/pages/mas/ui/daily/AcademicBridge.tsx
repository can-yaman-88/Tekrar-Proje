import { examPath, paths, taskPath } from '@shared/config';
import { formatMinutes, formatRelativeDay } from '@shared/lib/date';
import { buttonStyles, Skeleton } from '@shared/ui';
import { ArrowUpRight, CalendarClock, FileClock, GraduationCap, Lock } from 'lucide-react';
import { Link } from 'react-router';
import type { MasDailyModel } from '../../model/useMasDaily';

/**
 * 🎓 Akademik Köprü — the study side through glass. Counts, deadlines and
 * exams to plan around; nothing here can be ticked. A click goes to the
 * study screens, where that work lives.
 */
export function AcademicBridge({ vm }: { vm: MasDailyModel }) {
  const { bridge } = vm;
  return (
    <section aria-labelledby="mas-bridge-title" className="neon-panel flex min-w-0 flex-col">
      <header className="flex items-center gap-2.5 border-b border-border px-4 py-3">
        <GraduationCap className="size-[18px] text-[var(--neon-cyan)]" aria-hidden />
        <h2 id="mas-bridge-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Akademik köprü
        </h2>
        <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-fg-subtle">
          <Lock className="size-3" aria-hidden /> salt-okunur
        </span>
      </header>
      <div className="flex-1 space-y-4 p-4">
        {vm.bridgeLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <>
            <Link
              to={paths.home}
              className="group flex items-center gap-3 rounded-xl border border-border bg-background/60 px-3.5 py-3 transition-colors hover:border-[var(--neon-cyan)]"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs text-fg-subtle">Bugün açık akademik iş</p>
                <p className="font-mono text-lg text-fg tabular-nums">
                  {bridge.todayOpenCount} görev · {formatMinutes(bridge.todayOpenMinutes)}
                </p>
                {bridge.overdueCount > 0 ? <p className="text-xs text-warning">{bridge.overdueCount} tanesi gecikmiş</p> : null}
              </div>
              <ArrowUpRight className="size-4 text-fg-subtle transition-colors group-hover:text-[var(--neon-cyan)]" aria-hidden />
            </Link>

            <BridgeList
              icon={FileClock}
              title="Yaklaşan teslimler"
              empty="Önümüzdeki 7 günde ödev teslimi yok."
              rows={bridge.deadlines.map((row) => ({
                key: row.id,
                to: taskPath(row.id),
                title: row.title,
                meta: row.course,
                when: formatRelativeDay(row.dueDate, vm.today),
                urgent: row.days <= 1,
              }))}
            />
            <BridgeList
              icon={CalendarClock}
              title="14 gün içindeki sınavlar"
              empty="İki hafta içinde sınav yok."
              rows={bridge.exams.map((row) => ({
                key: row.id,
                to: examPath(row.id),
                title: `${row.course} — ${row.title}`,
                meta: null,
                when: formatRelativeDay(row.examDate, vm.today),
                urgent: row.days <= 2,
              }))}
            />
            <Link to={paths.home} className={buttonStyles({ variant: 'ghost', size: 'sm' })}>
              Akademik ekrana git
              <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
          </>
        )}
      </div>
    </section>
  );
}

function BridgeList({
  icon: Icon,
  title,
  empty,
  rows,
}: {
  icon: typeof FileClock;
  title: string;
  empty: string;
  rows: { key: string; to: string; title: string; meta: string | null; when: string; urgent: boolean }[];
}) {
  return (
    <div className="space-y-1.5">
      <p className="flex items-center gap-1.5 text-xs font-medium text-fg-muted">
        <Icon className="size-3.5" aria-hidden /> {title}
      </p>
      {rows.length === 0 ? (
        <p className="text-[13px] text-fg-subtle">{empty}</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((row) => (
            <li key={row.key}>
              <Link to={row.to} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-colors hover:bg-surface-hover">
                <span className="min-w-0 flex-1 truncate text-fg">{row.title}</span>
                {row.meta ? <span className="shrink-0 text-fg-subtle">{row.meta}</span> : null}
                <span className={row.urgent ? 'shrink-0 font-mono text-warning' : 'shrink-0 font-mono text-fg-muted'}>{row.when}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
