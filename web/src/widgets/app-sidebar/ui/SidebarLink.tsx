import { cn } from '@shared/lib/cn';
import { NavLink, useLocation } from 'react-router';
import type { NavItem } from '../model/navigation';

export function SidebarLink({
  item,
  collapsed,
  onNavigate,
  badge,
  badgeTone = 'primary',
  badgeLabel = 'açık soru',
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: () => void;
  badge?: number;
  badgeTone?: 'primary' | 'warning';
  /** What the number counts, for screen readers ("3 açık soru"). */
  badgeLabel?: string;
}) {
  const Icon = item.icon;
  const { pathname } = useLocation();
  const elsewhere = item.except?.some((path) => pathname === path || pathname.startsWith(`${path}/`)) ?? false;
  const count = badge && badge > 0 ? badge : 0;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      title={collapsed ? (count > 0 ? `${item.label} (${count})` : item.label) : undefined}
      className={({ isActive }) =>
        cn(
          'group relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors',
          collapsed && 'justify-center px-0',
          isActive && !elsewhere
            ? 'bg-primary-muted font-medium text-primary shadow-[inset_3px_0_0_var(--primary)]'
            : 'text-fg-muted hover:bg-surface-hover hover:text-fg',
        )
      }
    >
      <Icon className="size-[18px] shrink-0" aria-hidden />
      {collapsed ? <span className="sr-only">{item.label}</span> : <span className="min-w-0 flex-1 truncate">{item.label}</span>}
      {count > 0 ? (
        collapsed ? (
          <span
            className={cn(
              'pointer-events-none absolute top-1.5 right-1.5 size-2 rounded-full',
              badgeTone === 'warning' ? 'bg-warning' : 'bg-primary',
            )}
            aria-label={`${count} ${badgeLabel}`}
          />
        ) : (
          <span
            className={cn(
              'ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums',
              badgeTone === 'warning' ? 'bg-warning-muted text-warning' : 'bg-primary text-on-primary',
            )}
            aria-label={`${count} ${badgeLabel}`}
          >
            {count}
          </span>
        )
      ) : null}
    </NavLink>
  );
}
