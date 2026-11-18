import { monthLabel, numberSuffix, type MonthVerdict } from '@domain/mas-goals';
import { cn } from '@shared/lib/cn';
import { formatMinutes, formatShortDate } from '@shared/lib/date';
import { Button, Skeleton } from '@shared/ui';
import { ChevronLeft, ChevronRight, FolderKanban, Gauge, GraduationCap, ListChecks, Zap } from 'lucide-react';
import type { MonthStanding } from '@domain/mas-goals';
import type { MasMonthlyModel } from '../../model/useMasMonthly';

const VERDICT: Record<MonthVerdict, { tone: 'success' | 'warning' | 'danger' | 'neutral'; text: string }> = {
  none: { tone: 'neutral', text: 'Bu ay için hedef yok' },
  upcoming: { tone: 'neutral', text: 'Ay henüz başlamadı' },
  ahead: { tone: 'success', text: 'Takvimin önündesin' },
  on_track: { tone: 'warning', text: 'Başabaş' },
  behind: { tone: 'danger', text: 'Geride' },
};

const TONE = {
  success: 'border-success/50 bg-success-muted text-success',
  warning: 'border-warning/50 bg-warning-muted text-warning',
  danger: 'border-danger/50 bg-danger-muted text-danger',
  neutral: 'border-border bg-surface text-fg-muted',
} as const;

const DOT = { success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger', neutral: 'bg-fg-subtle' } as const;

function verdictText(standing: MonthStanding): string {
  const base = VERDICT[standing.verdict].text;
  if (standing.verdict !== 'behind') return base;
  if (standing.missingMinutes > 0) return `Ay kapandı — ${formatMinutes(standing.missingMinutes)} eksik kaldı`;
  return `${base} — haftalık +${formatMinutes(standing.weeklyExtraMinutes)} gerekli`;
}

/** Aylık genel durum: how much of the month is gone, how far its goals are, and the verdict against the plan. */
export function MonthOverviewPanel({ vm }: { vm: MasMonthlyModel }) {
  const { standing } = vm.overview;
  const tone = VERDICT[standing.verdict].tone;
  return (
    <section aria-labelledby="mas-month-title" className="neon-panel space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Gauge className="size-[18px] text-primary" aria-hidden />
        <h2 id="mas-month-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Aylık genel durum
        </h2>
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={vm.previous} aria-label="Önceki ay">
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <span className="min-w-[8.5rem] text-center font-mono text-[13px] font-semibold text-fg">{monthLabel(vm.monthDate)}</span>
          <Button size="sm" variant="ghost" onClick={vm.next} aria-label="Sonraki ay">
            <ChevronRight className="size-4" aria-hidden />
          </Button>
          {vm.isThisMonth ? null : (
            <Button size="sm" variant="secondary" onClick={vm.thisMonth}>
              Bu ay
            </Button>
          )}
        </div>
      </div>

      {vm.isLoading ? (
        <Skeleton className="h-28 w-full" />
      ) : (
        <>
          <p className="text-[15px] text-fg">
            Ayın %{standing.elapsedPercent}
            {numberSuffix(standing.elapsedPercent, 'possessive')} geçti · Aylık hedeflerin %{standing.progressPercent}
            {numberSuffix(standing.progressPercent, 'possessive')} tamamlandı
          </p>
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
            <Bar label="Zaman" percent={standing.elapsedPercent} className="bg-[var(--neon-cyan)]" />
            <Bar label="İlerleme" percent={standing.progressPercent} marker={standing.expectedPercent} className="bg-primary neon:shadow-[0_0_12px_var(--neon)]" />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className={cn('inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[13px] font-semibold', TONE[tone])}>
              <span className={cn('size-2.5 rounded-full', DOT[tone])} aria-hidden />
              {verdictText(standing)}
            </span>
            {standing.verdict === 'none' || standing.verdict === 'upcoming' ? null : (
              <span className="text-xs text-fg-muted">
                Plana göre bugün %{standing.expectedPercent} olmalıydı (sınav haftaları hafif sayılır).
              </span>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Stat icon={Zap} label="Ay içi MAS derin iş" value={formatMinutes(vm.overview.deepMinutes)} />
            <Stat icon={ListChecks} label="Tamamlanan görev" value={String(vm.overview.doneTasks)} />
            <Stat icon={FolderKanban} label="Aktif yan proje" value={String(vm.overview.activeProjects)} />
            <Stat
              icon={GraduationCap}
              label="Sınav koruması"
              value={vm.overview.examWeeks.length === 0 ? 'sınav yok' : `${vm.overview.examWeeks.length} hafta hafif`}
            />
          </dl>
          {vm.overview.examWeeks.length > 0 ? (
            <ul className="space-y-1 text-[13px]">
              {vm.overview.examWeeks.map((week) => (
                <li key={week.weekNumber} className="flex flex-wrap items-center gap-x-2 text-fg-muted">
                  <GraduationCap className="size-3.5 text-warning" aria-hidden />
                  <span className="font-mono text-fg">
                    {week.weekNumber}. hafta ({formatShortDate(week.weekStart)} – {formatShortDate(week.weekEnd)})
                  </span>
                  <span>{week.exams.join(', ')}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}

function Bar({ label, percent, marker, className }: { label: string; percent: number; marker?: number; className: string }) {
  return (
    <>
      <span className="font-mono text-xs text-fg-muted">{label}</span>
      <span className="flex items-center gap-2">
        <span className="relative h-2.5 flex-1 overflow-hidden rounded-full border border-border bg-background" aria-hidden>
          <span className={cn('block h-full rounded-full transition-[width]', className)} style={{ width: `${Math.min(100, percent)}%` }} />
          {marker === undefined ? null : (
            <span className="absolute top-0 h-full w-0.5 bg-fg/70" style={{ left: `calc(${Math.min(100, marker)}% - 1px)` }} title={`Plan: %${marker}`} />
          )}
        </span>
        <span className="w-10 text-right font-mono text-xs text-fg tabular-nums">%{percent}</span>
      </span>
    </>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Zap; label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-background/60 px-3 py-2.5">
      <dt className="flex items-center gap-1.5 text-xs text-fg-subtle">
        <Icon className="size-3.5" aria-hidden /> {label}
      </dt>
      <dd className="mt-0.5 font-mono text-lg text-fg tabular-nums">{value}</dd>
    </div>
  );
}
