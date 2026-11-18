import { eventDay, eventLabel, LMS_KIND_LABEL, restorable, useDismissLms, useLmsDismissed } from '@entities/lms';
import { formatRelativeDay, formatShortDate, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button } from '@shared/ui';
import { Undo2 } from 'lucide-react';
import { useMemo } from 'react';

/**
 * "Yoksayılanlar": what the student dismissed and may still want — its date
 * not past — each one back to the inbox with "Geri getir", to be applied from
 * there like any other. Hidden while there is nothing to bring back.
 */
export function LmsDismissedFold({ showAttendance }: { showAttendance: boolean }) {
  const today = useToday();
  const dismissed = useLmsDismissed(today, true);
  const restore = useDismissLms();
  const list = useMemo(() => restorable(dismissed.data ?? [], today, showAttendance), [dismissed.data, today, showAttendance]);
  if (list.length === 0) return null;

  const restoring = restore.isPending ? new Set(restore.variables?.ids ?? []) : new Set<string>();
  return (
    <details className="rounded-xl border border-border px-3.5 py-2.5">
      <summary className="cursor-pointer text-sm font-medium text-fg">
        Yoksayılanlar <span className="font-normal text-fg-subtle">· {list.length}</span>
      </summary>
      <p className="mt-2 text-[12px] text-fg-subtle">Tarihi geçmemiş, yoksaydığın kayıtlar. Geri getirdiğin yukarıdaki listeye döner; oradan uygularsın.</p>
      <ul className="mt-1 divide-y divide-border" aria-label="Yoksayılan okul güncellemeleri">
        {list.map((event) => {
          const day = eventDay(event);
          return (
            <li key={event.id} className="flex items-center gap-2.5 py-2">
              <Badge tone={event.kind === 'assignment' ? 'primary' : event.kind === 'event' ? 'warning' : 'neutral'} className="h-5 shrink-0 px-2 text-[11px]">
                {LMS_KIND_LABEL[event.kind]}
              </Badge>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-fg">{eventLabel(event)}</p>
                <p className="text-[12px] text-fg-subtle">
                  {day ? `${event.kind === 'assignment' ? 'Teslim' : 'Tarih'} ${formatShortDate(day)} · ${formatRelativeDay(day, today)}` : 'Duyuru'}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                icon={Undo2}
                loading={restoring.has(event.id)}
                aria-label={`"${event.title}" güncellemesini geri getir`}
                onClick={() =>
                  restore.mutate(
                    { ids: [event.id], undo: true },
                    {
                      onSuccess: () => showToast('Okul güncellemelerine döndü: "Seçilenleri uygula" ile planına ekleyebilirsin.', 'success'),
                      onError: (error) => showToast(describeError(error).message, 'danger'),
                    },
                  )
                }
              >
                Geri getir
              </Button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
