import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { Badge, Button, Card, CardHeader, Skeleton } from '@shared/ui';
import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import type { AllocationRow, DayMode, TaskAllocationController } from '../model/useTaskAllocation';

const MODE_BADGE: Record<DayMode, { label: string; tone: 'neutral' | 'primary' | 'danger' }> = {
  auto: { label: 'otomatik', tone: 'neutral' },
  manual: { label: 'elle', tone: 'primary' },
  off: { label: 'kapalı', tone: 'danger' },
};

/**
 * One day's minutes. The number is taken when the field is left or Enter is
 * pressed — not on every keystroke, so typing "45" never passes through a "4"
 * that reshuffles the other days.
 */
function MinutesInput({ row, onCommit }: { row: AllocationRow; onCommit: (minutes: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const trimmed = text.trim();
    setText(null);
    if (trimmed === '') return;
    const value = Number.parseInt(trimmed, 10);
    if (Number.isFinite(value) && value !== row.minutes) onCommit(value);
  };
  return (
    <input
      inputMode="numeric"
      aria-label={`${row.label} için dakika`}
      value={text ?? String(row.minutes)}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setText(event.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
        if (event.key === 'Escape') setText(null);
      }}
      className={cn(
        'h-8 w-16 rounded-md border bg-surface px-2 text-right text-sm tabular-nums focus-visible:border-primary focus-visible:outline-none',
        row.mode === 'manual' ? 'border-primary/50' : 'border-border',
        row.mode === 'off' && 'text-fg-muted',
      )}
    />
  );
}

export function AllocationCard({ allocation }: { allocation: TaskAllocationController }) {
  return (
    <Card>
      <CardHeader
        icon={CalendarDays}
        title="Ödevin günlere dağılımı"
        description="Boş kapasitene göre dağıtıldı. Bir güne kendin rakam yazarsan o gün sabitlenir ve kalan iş diğer günlere yeniden dağılır; 0 yazmak o günü kapatır."
        actions={<Badge>kalan {formatMinutes(allocation.remainingMinutes)}</Badge>}
      />
      {allocation.isLoading ? (
        <div className="space-y-2 px-4 pb-4">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto border-t border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-fg-muted">
                  <th scope="col" className="px-4 py-2 font-medium">
                    Gün
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    O günün yükü
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Ödeve dakika
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    <span className="sr-only">Durum</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {allocation.rows.map((row) => {
                  const badge = MODE_BADGE[row.mode];
                  return (
                    <tr key={row.date} className={cn(row.mode === 'off' && 'bg-surface-muted/50')}>
                      <th scope="row" className="px-4 py-2 text-left font-normal text-fg first-letter:uppercase">
                        {row.label}
                      </th>
                      <td className="px-3 py-2 text-xs text-fg-muted">
                        {row.capacityMinutes === 0
                          ? 'kapalı gün'
                          : row.committedMinutes > 0
                            ? `${formatMinutes(row.committedMinutes)} başka iş / ${formatMinutes(row.capacityMinutes)}`
                            : `boş · ${formatMinutes(row.capacityMinutes)}`}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <MinutesInput row={row} onCommit={(minutes) => allocation.onSetDay(row.date, minutes)} />
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex items-center justify-end gap-2">
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                          {row.mode === 'auto' ? (
                            <button
                              type="button"
                              onClick={() => allocation.onCloseDay(row.date)}
                              className="text-xs font-medium text-fg-muted hover:text-danger"
                              aria-label={`${row.label} gününü kapat`}
                            >
                              kapat
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => allocation.onClearDay(row.date)}
                              className="text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
                              aria-label={`${row.label} gününü otomatiğe döndür`}
                            >
                              otomatik
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-3 border-t border-border px-4 py-4 sm:flex-row sm:items-center">
            <p className={cn('flex-1 text-xs', allocation.shortfallMinutes > 0 ? 'text-warning' : 'text-fg-muted')}>
              Dağıtılan {formatMinutes(allocation.allocatedMinutes)} / {formatMinutes(allocation.remainingMinutes)}
              {allocation.shortfallMinutes > 0
                ? ` — ${formatMinutes(allocation.shortfallMinutes)} sığacak gün yok`
                : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              {allocation.hasChanges ? (
                <Button variant="ghost" onClick={allocation.onDiscard} disabled={allocation.isSaving}>
                  Değişiklikleri bırak
                </Button>
              ) : null}
              <Button
                variant="secondary"
                disabled={allocation.isSaving || (!allocation.hasPinnedDays && !allocation.hasChanges)}
                onClick={allocation.onResetAll}
              >
                Hepsi otomatik
              </Button>
              <Button variant="secondary" loading={allocation.isSaving} disabled={!allocation.hasChanges} onClick={allocation.onSave}>
                Kaydet
              </Button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
