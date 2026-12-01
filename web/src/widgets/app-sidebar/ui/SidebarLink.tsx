import { cn } from '@shared/lib/cn';
import { NavLink, useLocation } from 'react-router';
import type { NavItem } from '../model/navigation';

export function SidebarLink({ item, collapsed, onNavigate }: { item: NavItem; collapsed: boolean; onNavigate?: () => void }) {
  const Icon = item.icon;
  const { pathname } = useLocation();
  const elsewhere = item.except?.some((path) => pathname === path || pathname.startsWith(`${path}/`)) ?? false;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          'group flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors',
          collapsed && 'justify-center px-0',
          isActive && !elsewhere
            ? 'bg-primary-muted font-medium text-primary shadow-[inset_3px_0_0_var(--primary)]'
            : 'text-fg-muted hover:bg-surface-hover hover:text-fg',
        )
      }
    >
      <Icon className="size-[18px] shrink-0" aria-hidden />
      {collapsed ? <span className="sr-only">{item.label}</span> : <span className="truncate">{item.label}</span>}
    </NavLink>
  );
}
