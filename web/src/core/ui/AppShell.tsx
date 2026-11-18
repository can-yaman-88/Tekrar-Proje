import { useAutoMistakeCards } from '@features/mistake-book';
import { useDocumentTitle, useRouteTitle } from '@shared/lib/router';
import { AppSidebar } from '@widgets/app-sidebar';
import { AppTopBar } from '@widgets/app-topbar';
import { CommandPalette } from '@widgets/command-palette';
import { MasTimerHost } from '@widgets/mas-timer-bar';
import { OutsideAiLiveHost } from '@widgets/outside-ai-live';
import { SessionDebriefHost } from '@widgets/session-debrief';
import { useCallback, useState } from 'react';
import { Outlet } from 'react-router';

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
        <AppTopBar onOpenNav={openDrawer} />
        <main id="main" tabIndex={-1} className="relative flex-1 overflow-y-auto focus:outline-none">
          <Outlet />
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
