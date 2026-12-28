import { useSetupGuide } from '@entities/setup-guide';
import { useAutoMistakeCards } from '@features/mistake-book';
import { paths } from '@shared/config';
import { useDocumentTitle, useRouteTitle } from '@shared/lib/router';
import { TestSiteStrip } from '@shared/ui';
import { BottomNav, SectionTabs, SideNav } from '@widgets/app-nav';
import { AppTopBar } from '@widgets/app-topbar';
import { CommandPalette } from '@widgets/command-palette';
import { MasTimerHost } from '@widgets/mas-timer-bar';
import { OutsideAiLiveHost } from '@widgets/outside-ai-live';
import { SessionDebriefHost } from '@widgets/session-debrief';
import { Navigate } from 'react-router';
import { ModuleGate } from './ModuleGate';

/**
 * The frame around every signed-in screen. The five sections are on the left
 * on a computer and at the bottom on a phone; the top bar and the section's
 * tabs are above the page, which scrolls on its own between them.
 */
export function AppShell() {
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
      <SideNav />
      <div className="flex min-w-0 flex-1 flex-col">
        <TestSiteStrip />
        <AppTopBar />
        <SectionTabs />
        <main id="main" tabIndex={-1} className="relative flex-1 overflow-y-auto focus:outline-none">
          <ModuleGate />
        </main>
        <BottomNav />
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
