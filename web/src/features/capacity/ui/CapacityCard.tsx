import { formatMinutes } from '@shared/lib/date';
import { Badge, Button, Card, CardHeader, ProgressBar, SegmentedControl, Skeleton } from '@shared/ui';
import { Gauge } from 'lucide-react';
import { useState } from 'react';
import type { CapacitySource } from '@domain/capacity';
import type { CapacityMode, CapacityRow } from '../model/capacity.view';
import type { CapacityController } from '../model/useLearnedCapacity';

const MODE_OPTIONS: readonly { value: CapacityMode; label: string }[] = [
  { value: 'auto', label: 'Otomatik' },
  { value: 'manual', label: 'Elle' },
  { value: 'closed', label: 'Kapalı' },
];

const BAR_TONE: Record<CapacitySource, 'primary' | 'success' | 'warning' | 'danger'> = {
  learned: 'primary',
  override: 'success',
  general: 'warning',
  default: 'warning',
  blocked: 'danger',
} as const;

/** Per weekday budget + provenance, editable per day. */
export function CapacityCard({ capacity }: { capacity: CapacityController }) {
  const scale = Math.max(180, ...capacity.rows.map((row) => row.minutes));

  return (
    <Card>
      <CardHeader
        icon={Gauge}
        title="Günlük çalışma kapasiten"
        description={`Haftada ${capacity.weeklyBudgetLabel} · ${capacity.historyLine}`}
      />
      <div className="space-y-1 px-5 pb-5">
        <p className="pb-2 text-[13px] text-fg-muted">
          Plan her günü kendi bütçesine göre doldurur. Bir güne tıklayıp kendi sayını girebilir ya da günü
          kapatabilirsin.
        </p>
        {capacity.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : (
          capacity.rows.map((row) => (
            <DayRow key={row.weekday} row={row} capacity={capacity} scale={scale} />
          ))
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-2">
          <LegendDot className="bg-primary" label="öğrenilen" />
          <LegendDot className="bg-success" label="senin sayın" />
          <LegendDot className="bg-warning" label="tahmini" />
        </div>
      </div>
    </Card>
  );
}

function DayRow({ row, capacity, scale }: { row: CapacityRow; capacity: CapacityController; scale: number }) {
  return (
    <div>
      <button
        type="button"
        aria-expanded={capacity.editing === row.weekday}
        aria-label={`${row.label}: ${row.minutes} dakika, ${row.sourceLabel}. Düzenlemek için tıkla.`}
        onClick={() => capacity.onEdit(row.weekday)}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-surface-hover"
      >
        <span className="w-10 shrink-0 text-[13px] text-fg-muted">{row.shortLabel}</span>
        <span className="min-w-0 flex-1">
          <ProgressBar value={row.minutes / scale} tone={BAR_TONE[row.source]} label={`${row.label} kapasite`} />
        </span>
        <span className="flex w-32 shrink-0 flex-col items-end">
          <span className="text-[13px] text-fg">{row.source === 'blocked' ? 'kapalı' : formatMinutes(row.minutes)}</span>
          <Badge tone={row.source === 'override' ? 'success' : row.source === 'blocked' ? 'danger' : 'neutral'}>
            {row.sourceLabel}
          </Badge>
        </span>
      </button>
      {row.classMinutes > 0 && row.budget !== row.minutes && row.source !== 'blocked' ? (
        <p className="pl-12 text-[13px] text-fg-muted">
          {formatMinutes(row.classMinutes)} ders var: planda {formatMinutes(row.budget)}.
        </p>
      ) : null}
      {capacity.editing === row.weekday ? <DayEditor row={row} capacity={capacity} /> : null}
    </div>
  );
}

function LegendDot({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-fg-muted">
      <span className={`size-2 rounded-full ${className}`} aria-hidden />
      {label}
    </span>
  );
}

function DayEditor({ row, capacity }: { row: CapacityRow; capacity: CapacityController }) {
  const initial: CapacityMode = row.source === 'blocked' ? 'closed' : row.source === 'override' ? 'manual' : 'auto';
  const [mode, setMode] = useState<CapacityMode>(initial);
  const clamp = (value: number) => Math.min(capacity.maxOverride, Math.max(capacity.minOverride, value));
  // The server takes 15–600: a closed day (0) or a learned day outside that range starts at the nearest legal value.
  const [minutes, setMinutes] = useState(() => row.override ?? clamp(row.minutes || 60));
  // What is being typed; taken (and brought into 15–600) on Enter, on leaving the field, or on save.
  const [typed, setTyped] = useState<string | null>(null);
  const current = (): number => {
    const value = typed === null || typed.trim() === '' ? minutes : Number.parseInt(typed, 10);
    return Number.isFinite(value) ? clamp(value) : minutes;
  };
  const commit = (): number => {
    const value = current();
    setMinutes(value);
    setTyped(null);
    return value;
  };
  const shift = (delta: number) => {
    setMinutes(clamp(current() + delta));
    setTyped(null);
  };
  const save = () => capacity.save(row.weekday, mode, mode === 'manual' ? commit() : null);
  const shown = current();
  const inputId = `capacity-minutes-${row.weekday}`;

  return (
    <div className="ml-12 space-y-3 rounded-lg bg-surface-muted p-3">
      <p className="text-[13px] text-fg-muted">{row.detail}</p>
      <SegmentedControl<CapacityMode>
        label={`${row.label} kapasite kipi`}
        options={MODE_OPTIONS}
        value={mode}
        onChange={setMode}
      />
      {mode === 'manual' ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={shown <= capacity.minOverride} onClick={() => shift(-capacity.step)}>
              − {capacity.step}
            </Button>
            <label htmlFor={inputId} className="flex flex-1 items-center justify-center gap-1.5">
              <span className="sr-only">{row.label} için dakika</span>
              <input
                id={inputId}
                inputMode="numeric"
                autoComplete="off"
                value={typed ?? String(minutes)}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setTyped(event.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
                onBlur={() => void commit()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    save();
                  }
                  if (event.key === 'Escape' && typed !== null) {
                    event.preventDefault();
                    event.stopPropagation();
                    setTyped(null);
                  }
                }}
                className="h-9 w-20 rounded-lg border border-border bg-surface px-2 text-center text-[15px] font-semibold tabular-nums text-fg focus-visible:border-primary focus-visible:outline-none"
              />
              <span className="text-sm text-fg-muted">dk</span>
            </label>
            <Button variant="secondary" size="sm" disabled={shown >= capacity.maxOverride} onClick={() => shift(capacity.step)}>
              + {capacity.step}
            </Button>
          </div>
          <p className="text-center text-xs text-fg-muted" aria-live="polite">
            {formatMinutes(shown)} · {capacity.minOverride}–{capacity.maxOverride} dk arası yazabilirsin
          </p>
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <Button
          loading={capacity.isSaving}
          onClick={save}
          className="flex-1"
        >
          Kaydet
        </Button>
        <Button variant="ghost" disabled={capacity.isSaving} onClick={capacity.onCloseEditor}>
          Vazgeç
        </Button>
      </div>
    </div>
  );
}
