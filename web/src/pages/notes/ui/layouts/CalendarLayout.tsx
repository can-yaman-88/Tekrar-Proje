import type { IsoDate } from '@contracts/enums.contract';
import { type Note, noteDateOf, noteDisplayTitle, notePlaceColor } from '@entities/note';
import { notePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { IconButton } from '@shared/ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { monthGrid, shiftMonth } from '../../model/calendar';

const WEEKDAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
/**
 * The calendar: each note on its day — its own date (Tarih), a daily note's
 * day, else the day it was written.
 */
export function CalendarLayout({ notes, month, today, onMonth }: { notes: readonly Note[]; month: string; today: IsoDate; onMonth: (month: string) => void }) {
  const days = useMemo(() => monthGrid(month), [month]);
  const byDay = useMemo(() => {
    const map = new Map<string, Note[]>();
    for (const note of notes) {
      const day = noteDateOf(note);
      map.set(day, [...(map.get(day) ?? []), note]);
    }
    return map;
  }, [notes]);
  const title = new Date(`${month}-15T12:00:00`).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });

  return (
    <div className="p-3">
      <div className="mb-3 flex items-center gap-2">
        <IconButton size="sm" icon={ChevronLeft} label="Önceki ay" onClick={() => onMonth(shiftMonth(month, -1))} />
        <h3 className="min-w-36 text-center text-sm font-semibold text-fg capitalize">{title}</h3>
        <IconButton size="sm" icon={ChevronRight} label="Sonraki ay" onClick={() => onMonth(shiftMonth(month, 1))} />
        <button type="button" className="ml-1 text-xs text-fg-muted hover:text-fg" onClick={() => onMonth(today.slice(0, 7))}>
          Bu ay
        </button>
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-border bg-border text-[12px]">
        {WEEKDAYS.map((day) => (
          <div key={day} className="bg-surface-muted px-2 py-1 text-center text-[11px] font-medium text-fg-muted">
            {day}
          </div>
        ))}
        {days.map((day) => {
          const inMonth = day.startsWith(month);
          const list = byDay.get(day) ?? [];
          return (
            <div key={day} className={cn('min-h-24 bg-surface p-1.5', !inMonth && 'bg-surface-muted/40 text-fg-subtle')}>
              <div className={cn('mb-1 text-right text-[11px] tabular-nums', day === today && 'font-bold text-primary')}>{Number(day.slice(8))}</div>
              <ul className="space-y-0.5">
                {list.slice(0, 4).map((note) => (
                  <li key={note.id}>
                    <Link
                      to={notePath(note.id)}
                      className="block truncate rounded px-1 py-0.5 text-fg hover:bg-primary-muted"
                      style={notePlaceColor(note) ? { borderLeft: `3px solid ${notePlaceColor(note)}` } : undefined}
                      title={noteDisplayTitle(note)}
                    >
                      {noteDisplayTitle(note)}
                    </Link>
                  </li>
                ))}
                {list.length > 4 ? <li className="px-1 text-[11px] text-fg-subtle">+{list.length - 4} not</li> : null}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
