import { SkinToggleButton } from '@features/theme-switch';
import { useIsOnline } from '@shared/lib/network';
import { useRouteTitle } from '@shared/lib/router';
import { guidePath, sectionOf } from '@shared/config';
import { openPalette } from '@shared/lib/palette';
import { Badge, IconButton } from '@shared/ui';
import { CircleHelp, Search, WifiOff } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { RunningTimerPill } from './RunningTimerPill';
import { UserMenu } from './UserMenu';

/** The "?" button's question: Rehber reads which page the student is on from it. */
function guideQuestion(title: string | null, pathname: string): string {
  const page = title ? `“${title}” sayfasındayım (${pathname})` : `${pathname} adresindeyim`;
  return `${page}. Bu sayfa ne işe yarıyor, burada neler yapabilirim?`;
}

/** Above every screen: where the student is (on a phone), the search, the running clock and the account. */
export function AppTopBar() {
  const title = useRouteTitle();
  const isOnline = useIsOnline();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  return (
    <header className="relative z-30 flex h-12 shrink-0 items-center gap-2 border-b border-border bg-surface px-3 sm:px-4 lg:h-14 lg:px-8">
      {/* On a computer the menu on the left already says the section. */}
      <p className="min-w-0 flex-1 truncate text-sm font-semibold text-fg lg:hidden">{sectionOf(pathname)?.label ?? title}</p>

      <button
        type="button"
        onClick={openPalette}
        className="hidden h-10 w-full max-w-sm items-center gap-2 rounded-lg border border-border bg-background px-3 text-sm text-fg-muted hover:border-border-strong hover:text-fg lg:inline-flex"
        title="Ara ve komutlar (Ctrl+K)"
      >
        <Search className="size-4" aria-hidden />
        <span className="flex-1 text-left">Ara</span>
        <kbd className="rounded border border-border px-1 text-xs text-fg-muted">Ctrl K</kbd>
      </button>
      <span className="hidden flex-1 lg:block" aria-hidden />

      <RunningTimerPill />
      {isOnline ? null : (
        <Badge tone="warning" role="status">
          <WifiOff className="size-3.5" aria-hidden />
          Çevrimdışı
        </Badge>
      )}
      <div className="flex shrink-0 items-center gap-1">
        <IconButton icon={Search} label="Ara (Ctrl+K)" className="lg:hidden" onClick={openPalette} />
        <IconButton
          icon={CircleHelp}
          label="Rehber: bu sayfa ne işe yarıyor?"
          className="hidden sm:inline-flex"
          onClick={() => void navigate(guidePath(guideQuestion(title, pathname), { send: true }))}
        />
        <SkinToggleButton />
        <UserMenu askGuide={() => void navigate(guidePath(guideQuestion(title, pathname), { send: true }))} />
      </div>
    </header>
  );
}
