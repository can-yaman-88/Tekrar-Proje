import type { DayPulse as Pulse } from '@domain/mas';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { Skeleton } from '@shared/ui';
import { Activity } from 'lucide-react';
import type { MasDailyModel } from '../../model/useMasDaily';

/** Günün Nabzı: [Akademik] + [MAS derin iş] + [kalan boşluk], routine jobs beside it. */
export function DayPulse({ vm }: { vm: MasDailyModel }) {
  const { pulse, segments } = vm;
  return (
    <section aria-labelledby="mas-pulse-title" className="neon-panel p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Activity className="size-[18px] text-primary" aria-hidden />
        <h2 id="mas-pulse-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Günün nabzı
        </h2>
        {vm.pulseReady ? (
          <p className="ml-auto font-mono text-xs text-fg-muted tabular-nums">
            bütçe <span className="text-fg">{formatMinutes(pulse.capacityMinutes)}</span>
          </p>
        ) : null}
      </div>

      {vm.pulseReady ? (
        <>
          <div
            className="mt-4 flex h-4 overflow-hidden rounded-full border border-border bg-background"
            role="img"
            aria-label={pulseLabel(pulse)}
          >
            <span className="h-full bg-[var(--neon-cyan)] transition-[width]" style={{ width: `${segments.academic}%` }} />
            <span className="h-full bg-primary transition-[width] neon:shadow-[0_0_14px_var(--neon)]" style={{ width: `${segments.deep}%` }} />
            <span
              className="h-full bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--neon)_10%,transparent)_0_6px,transparent_6px_12px)] transition-[width]"
              style={{ width: `${segments.free}%` }}
            />
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-x-5">
            <Legend swatch="bg-[var(--neon-cyan)]" label="Akademik" value={pulse.academicMinutes} />
            <Legend swatch="bg-primary" label="MAS derin iş" value={pulse.deepMinutes} />
            <Legend swatch="border border-primary/50" label={pulse.overMinutes > 0 ? 'Aşım' : 'Kalan boşluk'} value={pulse.overMinutes > 0 ? pulse.overMinutes : pulse.freeMinutes} danger={pulse.overMinutes > 0} />
            <div className="flex items-center gap-2 text-[13px] text-fg-muted">
              <span className="font-mono text-fg">+ {pulse.routineCount}</span> rutin iş
              {pulse.routineMinutes > 0 ? <span className="text-fg-subtle">(~{formatMinutes(pulse.routineMinutes)}, bütçeyi etkilemez)</span> : null}
            </div>
          </dl>
        </>
      ) : (
        <Skeleton className="mt-4 h-10 w-full" />
      )}
    </section>
  );
}

function Legend({ swatch, label, value, danger = false }: { swatch: string; label: string; value: number; danger?: boolean }) {
  return (
    <div className="flex items-center gap-2 text-[13px]">
      <span className={cn('size-2.5 shrink-0 rounded-sm', danger ? 'bg-danger' : swatch)} aria-hidden />
      <dt className="text-fg-muted">{label}</dt>
      <dd className={cn('font-mono tabular-nums', danger ? 'text-danger' : 'text-fg')}>{formatMinutes(value)}</dd>
    </div>
  );
}

function pulseLabel(pulse: Pulse): string {
  const rest = pulse.overMinutes > 0 ? `${formatMinutes(pulse.overMinutes)} aşım` : `${formatMinutes(pulse.freeMinutes)} boş`;
  return `Bugün: akademik ${formatMinutes(pulse.academicMinutes)}, MAS derin iş ${formatMinutes(pulse.deepMinutes)}, ${rest}; ${pulse.routineCount} rutin iş.`;
}
