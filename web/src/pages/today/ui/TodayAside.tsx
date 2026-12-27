import { formatElapsed, type TaskSession } from '@entities/task-session';
import { paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { buttonStyles, Card, Skeleton } from '@shared/ui';
import { ChevronDown, Moon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { UpcomingItem } from '../model/upcoming';

/** The nearest exam or hand-in; the ones after it open on demand. */
export function UpcomingCard({ items }: { items: readonly UpcomingItem[] }) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const more = items.length - 1;
  return (
    <Card aria-labelledby="today-upcoming">
      <h2 id="today-upcoming" className="px-4 pt-4 pb-2 text-sm font-semibold text-fg">
        En yakın sınav ya da teslim
      </h2>
      <ul className={cn(more === 0 && 'pb-2')}>
        {(all ? items : items.slice(0, 1)).map((item) => (
          <li key={item.key}>
            <Link to={item.to} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-surface-hover">
              <span aria-hidden className="h-8 w-1 shrink-0 rounded-full" style={{ backgroundColor: item.accent }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-fg">{item.title}</span>
                <span className="block truncate text-xs text-fg-muted">
                  {item.kind === 'exam' ? 'Sınav' : 'Teslim'} · {item.course} · {item.dayLabel}
                </span>
              </span>
              <span className={cn('shrink-0 text-sm font-semibold tabular-nums', item.isClose ? 'text-warning' : 'text-fg')}>{item.countdown}</span>
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="flex h-10 w-full items-center gap-1 rounded-b-xl px-4 text-xs font-medium text-fg-muted hover:text-fg pointer-coarse:h-11"
        >
          <ChevronDown className={cn('size-3.5 transition-transform', all && 'rotate-180')} aria-hidden />
          {all ? 'Yalnız en yakını göster' : `Sonraki ${more} tarih`}
        </button>
      ) : null}
    </Card>
  );
}

export function UpcomingSkeleton() {
  return <Skeleton className="h-28 w-full" />;
}

/** The time worked today, the running clock counted in. */
export function ClockCard({ minutesToday, running }: { minutesToday: number; running: TaskSession | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!running && minutesToday === 0) return null;
  return (
    <Card aria-label="Çalışma süresi" className="flex items-center justify-between gap-3 px-4 py-3">
      <div>
        <h2 className="text-sm font-semibold text-fg">Bugün çalıştığın süre</h2>
        {running ? <p className="text-xs text-fg-muted">Sayaç açık: {formatElapsed(running.startedAt, new Date(now))}</p> : null}
      </div>
      <p className="text-lg font-semibold text-fg tabular-nums">{formatMinutes(minutesToday)}</p>
    </Card>
  );
}

/** "Günü kapat": the daily report. The day's only big button once the work is done. */
export function CloseDayCard({ isClosed, isMain }: { isClosed: boolean; isMain: boolean }) {
  return (
    <Card aria-label="Günü kapat" className="space-y-3 p-4">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold text-fg">{isClosed ? 'Bugünü kapattın' : 'Günü kapat'}</h2>
        <p className="text-sm text-fg-muted">
          {isClosed
            ? 'Aklına gelen bir şey olursa yine yazabilirsin.'
            : 'Ne yaptığını, nerede takıldığını birkaç cümleyle yaz; yarının planı ona göre düzelir.'}
        </p>
      </div>
      <Link to={paths.checkIn} className={buttonStyles({ variant: isMain && !isClosed ? 'primary' : 'secondary', fullWidth: true })}>
        <Moon className="size-4" aria-hidden />
        {isClosed ? 'Bir şey ekle' : 'Günü kapat'}
      </Link>
    </Card>
  );
}
