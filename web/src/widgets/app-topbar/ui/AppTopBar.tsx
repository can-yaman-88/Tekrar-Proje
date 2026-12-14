import { useStudentQuestions } from '@entities/outside-ai';
import { selectUserId, useSessionStore } from '@entities/session';
import { SkinToggleButton, ThemeToggleButton } from '@features/theme-switch';
import { formatLongDate, useToday } from '@shared/lib/date';
import { useIsOnline } from '@shared/lib/network';
import { useRouteTitle } from '@shared/lib/router';
import { guidePath, paths } from '@shared/config';
import { openPalette } from '@shared/lib/palette';
import { Badge, buttonStyles, IconButton } from '@shared/ui';
import { CircleHelp, Menu as MenuIcon, MessageSquareReply, NotebookPen, Search, WifiOff } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router';
import { RunningTimerPill } from './RunningTimerPill';
import { UserMenu } from './UserMenu';

export interface AppTopBarProps {
  /** Opens the sidebar drawer; the button shows only below the desktop breakpoint. */
  onOpenNav: () => void;
}

/** The "?" button's question: Rehber reads which page the student is on from it. */
function guideQuestion(title: string | null, pathname: string): string {
  const page = title ? `“${title}” sayfasındayım (${pathname})` : `${pathname} adresindeyim`;
  return `${page}. Bu sayfa ne işe yarıyor, burada neler yapabilirim?`;
}

export function AppTopBar({ onOpenNav }: AppTopBarProps) {
  const title = useRouteTitle();
  const today = useToday();
  const isOnline = useIsOnline();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const userId = useSessionStore(selectUserId);
  const questions = useStudentQuestions(userId !== null);
  const openQuestions = (questions.data ?? []).filter((row) => row.answeredAt === null);
  const hasUrgent = openQuestions.some((row) => row.urgent);

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface/80 px-3 backdrop-blur sm:px-4 lg:px-6">
      <IconButton icon={MenuIcon} label="Menüyü aç" className="lg:hidden" onClick={onOpenNav} />
      <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-fg">{title}</p>

      <button
        type="button"
        onClick={openPalette}
        className="hidden h-8 items-center gap-2 rounded-lg border border-border bg-surface px-2.5 text-[13px] text-fg-muted hover:border-border-strong hover:text-fg md:inline-flex"
        title="Ara ve komutlar (Ctrl+K)"
      >
        <Search className="size-3.5" aria-hidden />
        Ara
        <kbd className="rounded border border-border px-1 text-[10px] text-fg-subtle">Ctrl K</kbd>
      </button>
      <IconButton icon={Search} label="Ara (Ctrl+K)" className="md:hidden" onClick={openPalette} />
      <RunningTimerPill />
      {openQuestions.length > 0 ? (
        <Link
          to={paths.home}
          title={`Claude soruyor (${openQuestions.length} açık soru)`}
          className="inline-flex items-center"
        >
          <Badge tone={hasUrgent ? 'warning' : 'primary'}>
            <MessageSquareReply className="size-3.5" aria-hidden />
            <span className="hidden sm:inline">Claude soruyor</span>
            <span className="tabular-nums">{openQuestions.length}</span>
          </Badge>
        </Link>
      ) : null}
      {isOnline ? null : (
        <Badge tone="warning" role="status">
          <WifiOff className="size-3.5" aria-hidden />
          Çevrimdışı
        </Badge>
      )}
      {pathname === paths.checkIn ? null : (
        <Link to={paths.checkIn} className={buttonStyles({ variant: 'primary', size: 'sm' })} title="Günlük değerlendirme yaz">
          <NotebookPen className="size-3.5" aria-hidden />
          <span className="hidden sm:inline">Değerlendir</span>
          <span className="sr-only sm:hidden">Günlük değerlendirme</span>
        </Link>
      )}
      <time dateTime={today} className="hidden px-2 text-sm text-fg-muted first-letter:uppercase md:block">
        {formatLongDate(today)}
      </time>
      <div className="flex items-center gap-1">
        <IconButton
          icon={CircleHelp}
          label="Rehber: bu sayfa ne işe yarıyor?"
          onClick={() => void navigate(guidePath(guideQuestion(title, pathname), { send: true }))}
        />
        <SkinToggleButton />
        <ThemeToggleButton />
        <UserMenu />
      </div>
    </header>
  );
}
