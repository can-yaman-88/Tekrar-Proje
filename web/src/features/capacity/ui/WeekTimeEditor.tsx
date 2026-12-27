import { WEEKDAY_LABEL, WEEKDAYS } from '@entities/class-session';
import { formatMinutes } from '@shared/lib/date';
import { Button, Skeleton } from '@shared/ui';
import { Minus, Plus } from 'lucide-react';
import type { WeekTimeController } from '../model/useWeekTime';

const PRESETS = [
  { label: 'Günde 1 saat', minutes: 60 },
  { label: 'Günde 2 saat', minutes: 120 },
  { label: 'Günde 3 saat', minutes: 180 },
] as const;

/** The seven days with their minutes; a preset fills them all, the buttons correct one. */
export function WeekTimeEditor({ week }: { week: WeekTimeController }) {
  if (week.isLoading) return <Skeleton className="h-72 w-full rounded-xl" />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {PRESETS.map((preset) => (
          <Button key={preset.minutes} variant="secondary" size="sm" disabled={week.isSaving} onClick={() => week.onAll(preset.minutes)}>
            {preset.label}
          </Button>
        ))}
      </div>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {WEEKDAYS.map((day) => (
          <li key={day} className="flex items-center gap-2 px-3 py-1.5">
            <span className="flex-1 text-[15px] text-fg">{WEEKDAY_LABEL[day]}</span>
            <Button variant="ghost" icon={Minus} disabled={week.isSaving || week.time[day] === 0} onClick={() => week.onLess(day)} aria-label={`${WEEKDAY_LABEL[day]} azalt`} />
            <span className="w-24 text-center text-[15px] font-medium text-fg tabular-nums" aria-live="polite">
              {week.time[day] === 0 ? 'çalışmam' : formatMinutes(week.time[day])}
            </span>
            <Button variant="ghost" icon={Plus} disabled={week.isSaving} onClick={() => week.onMore(day)} aria-label={`${WEEKDAY_LABEL[day]} artır`} />
          </li>
        ))}
      </ul>
      <p className="text-[15px] text-fg">
        Haftada toplam <strong className="tabular-nums">{formatMinutes(week.total)}</strong>.
      </p>
    </div>
  );
}
