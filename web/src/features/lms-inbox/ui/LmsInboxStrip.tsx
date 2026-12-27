import { paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Button, buttonStyles } from '@shared/ui';
import { CheckCheck, ChevronRight, X } from 'lucide-react';
import { Link } from 'react-router';
import type { LmsInboxController } from '../model/useLmsInbox';
import { ApplyResult } from './ApplyResult';
import { LmsEventItem } from './LmsEventItem';

const SHOWN = 3;

/**
 * What came from the school, under its line on Bugün: the suggestions,
 * ticked, applied together as one "/okul" check-in — nothing changes until
 * the student says so. Empty when the radar is not connected or nothing waits.
 */
export function LmsInboxStrip({ inbox }: { inbox: LmsInboxController }) {
  if (inbox.result) return <ApplyResult result={inbox.result} onClose={inbox.clearResult} />;
  if (!inbox.link || inbox.inbox.length === 0) return null;

  const shown = inbox.inbox.slice(0, SHOWN);
  const more = inbox.inbox.length - shown.length;
  // Only what is on screen is applied from here; the rest waits on the Radar page.
  const ticked = shown.filter((event) => inbox.selectedIds.has(event.id)).map((event) => event.id);
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {shown.map((event) => (
          <li key={event.id}>
            <LmsEventItem
              compact
              event={event}
              checked={inbox.selectedIds.has(event.id)}
              onToggle={() => inbox.toggle(event)}
              onIgnore={() => inbox.ignore([event.id])}
            />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {ticked.length > 0 ? (
          <Button size="sm" variant="secondary" icon={CheckCheck} loading={inbox.applying} onClick={() => inbox.applySelected(ticked)}>
            Seçilenleri uygula ({ticked.length})
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" icon={X} onClick={() => inbox.ignore(shown.map((event) => event.id))}>
          Yoksay
        </Button>
        <Link to={paths.radar} className={cn(buttonStyles({ variant: 'ghost', size: 'sm' }), 'ml-auto')}>
          {more > 0 ? `${more} tane daha` : 'Okul takviminde aç'}
          <ChevronRight className="size-3.5" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
