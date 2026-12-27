import { useHiddenModules } from '@entities/profile';
import { sectionOf, tabOf, visibleSections } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router';

/**
 * The screens inside the section the student is in, as tabs above the page.
 * A section with one screen has no tabs. On a narrow screen the row scrolls
 * sideways and brings the current tab into view.
 */
export function SectionTabs() {
  const { pathname } = useLocation();
  const hidden = useHiddenModules();
  const currentRef = useRef<HTMLAnchorElement>(null);
  const current = sectionOf(pathname);
  const section = current ? visibleSections(hidden).find((one) => one.id === current.id) : undefined;
  const lit = section ? tabOf(section, pathname)?.to : undefined;

  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [lit]);

  if (!section || section.tabs.length < 2) return null;
  return (
    <nav aria-label={`${section.label} sekmeleri`} className="shrink-0 border-b border-border bg-surface">
      <ul className="flex overflow-x-auto px-2 [scrollbar-width:none] sm:px-4 lg:px-8">
        {section.tabs.map((tab) => {
          const isCurrent = tab.to === lit;
          return (
            <li key={tab.to} className="shrink-0">
              <Link
                ref={isCurrent ? currentRef : undefined}
                to={tab.to}
                aria-current={isCurrent ? 'page' : undefined}
                className={cn(
                  'flex h-10 items-center border-b-2 px-3 text-sm whitespace-nowrap pointer-coarse:h-11',
                  isCurrent ? 'border-primary font-semibold text-primary' : 'border-transparent text-fg-muted hover:text-fg',
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
