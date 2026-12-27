import { cn } from '@shared/lib/cn';
import { Link } from 'react-router';
import { useSections } from '../model/useSections';
import { WaitingMark } from './WaitingMark';

/** The phone's menu: the same five sections at the bottom, icon over name, always in reach of the thumb. */
export function BottomNav() {
  const sections = useSections();
  return (
    <nav
      aria-label="Ana menü"
      className="shrink-0 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul className="flex h-14">
        {sections.map((section) => (
          <li key={section.id} className="min-w-0 flex-1">
            <Link
              to={section.to}
              aria-current={section.isCurrent ? 'page' : undefined}
              className={cn(
                'relative flex h-full flex-col items-center justify-center gap-0.5 text-xs',
                section.isCurrent ? 'font-semibold text-primary' : 'text-fg-muted',
              )}
            >
              <section.icon className="size-5" aria-hidden />
              <span className="max-w-full truncate">{section.label}</span>
              <WaitingMark waiting={section.waiting} floating />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
