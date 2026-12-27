import { paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Page } from '@shared/ui';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { groupOf, SETTINGS_GROUPS } from '../model/groups';
import { GROUP_CARDS } from './SettingsGroups';

/**
 * Ayarlar in five groups. A computer shows the list beside the open group; a
 * phone shows the list first, then the group with a way back.
 */
export function SettingsPage() {
  const { search, hash } = useLocation();
  const asked = groupOf(search, hash);
  const current = SETTINGS_GROUPS.find((group) => group.id === asked) ?? SETTINGS_GROUPS[0];
  const Cards = GROUP_CARDS[current?.id ?? 'hesap'];

  // A link to one card ("Ayarlar › Yapay zekâ anahtarı"): its group opens and the card comes into view.
  useEffect(() => {
    if (!hash) return;
    const timer = setTimeout(() => document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 150);
    return () => clearTimeout(timer);
  }, [hash]);

  return (
    <Page title="Ayarlar">
      <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <nav aria-label="Ayar grupları" className={cn(asked !== null && 'hidden lg:block')}>
          <ul className="overflow-hidden rounded-xl border border-border bg-surface lg:sticky lg:top-6">
            {SETTINGS_GROUPS.map((group) => {
              const isOpen = group === current;
              return (
                <li key={group.id} className="border-t border-border first:border-t-0">
                  <Link
                    to={`${paths.settings}?grup=${group.id}`}
                    aria-current={isOpen && asked !== null ? 'page' : undefined}
                    className={cn('flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-surface-hover', isOpen && 'lg:bg-primary-muted')}
                  >
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-sm font-medium text-fg', isOpen && 'lg:font-semibold lg:text-primary')}>{group.title}</span>
                      <span className="block text-xs text-fg-muted">{group.hint}</span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-fg-muted lg:hidden" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <section aria-label={current?.title} className={cn('min-w-0 space-y-3', asked === null && 'hidden lg:block')}>
          <div className="space-y-1">
            <Link to={paths.settings} className="inline-flex h-11 items-center gap-2 text-sm text-fg-muted hover:text-fg lg:hidden">
              <ArrowLeft className="size-4" aria-hidden />
              Bütün ayarlar
            </Link>
            <h2 className="text-lg font-semibold text-fg">{current?.title}</h2>
          </div>
          <Cards key={current?.id} />
        </section>
      </div>
    </Page>
  );
}
