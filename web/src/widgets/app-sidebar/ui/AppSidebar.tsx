import { cn } from '@shared/lib/cn';
import { useEffect, useEffectEvent, useRef } from 'react';
import { useCollapsed } from '../model/useCollapsed';
import { SidebarContent } from './SidebarContent';

export interface AppSidebarProps {
  /** Below the desktop breakpoint the sidebar is a drawer, opened from the top bar. */
  drawerOpen: boolean;
  onDrawerClose: () => void;
}

export function AppSidebar({ drawerOpen, onDrawerClose }: AppSidebarProps) {
  const [collapsed, toggleCollapsed] = useCollapsed();

  return (
    <>
      <aside
        className={cn(
          'hidden shrink-0 border-r border-border bg-surface/85 backdrop-blur transition-[width] duration-200 lg:block',
          collapsed ? 'w-[68px]' : 'w-64',
        )}
      >
        <SidebarContent collapsed={collapsed} onToggleCollapsed={toggleCollapsed} />
      </aside>
      {drawerOpen ? <SidebarDrawer onClose={onDrawerClose} /> : null}
    </>
  );
}

/** The narrow-screen sidebar: over the page, closed by Escape, the backdrop, × or following a link. */
function SidebarDrawer({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onClose);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    panelRef.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Gezinme menüsü">
      <div className="absolute inset-0 animate-fade-in bg-overlay" aria-hidden onClick={onClose} />
      <div ref={panelRef} className="relative h-full w-72 max-w-[85vw] animate-slide-in-left bg-surface shadow-raised">
        <SidebarContent collapsed={false} onClose={onClose} />
      </div>
    </div>
  );
}
