import { useHiddenModules } from '@entities/profile';
import { useSetupGuide } from '@entities/setup-guide';
import { useAutoMistakeCards } from '@features/mistake-book';
import { MODULES_SECTION_ID } from '@features/module-switches';
import { moduleOfPath, paths } from '@shared/config';
import { useDocumentTitle, useRouteTitle } from '@shared/lib/router';
import { EmptyState, TestSiteStrip } from '@shared/ui';
import { AppSidebar } from '@widgets/app-sidebar';
import { AppTopBar } from '@widgets/app-topbar';
import { CommandPalette } from '@widgets/command-palette';
import { MasTimerHost } from '@widgets/mas-timer-bar';
import { OutsideAiLiveHost } from '@widgets/outside-ai-live';
import { SessionDebriefHost } from '@widgets/session-debrief';
import { useCallback, useState } from 'react';
import { EyeOff } from 'lucide-react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router';

/**
 * The desktop frame around every signed-in screen: the sidebar on the left,
 * the top bar above the page, and the page scrolling on its own between them.
 */
export function AppShell() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  useDocumentTitle(useRouteTitle());
  // "Otomatik kart": mistake-book entries waiting for their card are written in the background.
  useAutoMistakeCards();
  // İlk kurulum sihirbazı: a new account sees the welcome once, before the app.
  const guide = useSetupGuide();
  if (guide.welcome) return <Navigate to={paths.welcome} replace />;

  // `relative` on the frame and on main: hidden labels (sr-only, absolute) far down a page stay inside the
  // scroller that shows them; otherwise they stretch the document and the whole window scrolls.
  return (
    <div className="relative flex h-dvh overflow-hidden">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-primary px-3 py-2 text-on-primary focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        İçeriğe geç
      </a>
      <AppSidebar drawerOpen={drawerOpen} onDrawerClose={closeDrawer} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TestSiteStrip />
        <AppTopBar onOpenNav={openDrawer} />
        <main id="main" tabIndex={-1} className="relative flex-1 overflow-y-auto focus:outline-none">
          <ModuleGate />
        </main>
      </div>
      {/* Yarış Mühendisi: asked after a session that overran or was left half done. */}
      <SessionDebriefHost />
      {/* The MAS stopwatch: a pill while it runs, and "Nerede kaldın?" when it stops. */}
      <MasTimerHost />
      {/* The live canvas: what an outside AI (Claude, ChatGPT… over MCP) does in Tekrar, as it happens. */}
      <OutsideAiLiveHost />
      {/* Ctrl/⌘+K: open any page, start a note, search everything. */}
      <CommandPalette />
    </div>
  );
}

/**
 * Modül kapatma: a page of a module the student hid (an old link, a bookmark)
 * says so and how to bring it back, instead of opening.
 */
function ModuleGate() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const hidden = useHiddenModules();
  const current = moduleOfPath(pathname);
  if (current === null || !hidden.includes(current.id)) return <Outlet />;
  return (
    <EmptyState
      icon={EyeOff}
      title={`${current.label} kapalı`}
      message="Bu bölümü Ayarlar’dan kapatmışsın. Verilerin duruyor; açınca her şey kaldığı gibi geri gelir."
      action={{ label: 'Ayarlar’dan aç', onClick: () => navigate(`${paths.settings}#${MODULES_SECTION_ID}`) }}
      secondaryAction={{ label: 'Bugün', onClick: () => navigate(paths.home) }}
      className="min-h-[60vh]"
    />
  );
}
