import { APP_NAME } from '@domain/app-name';
import { paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { IconButton, Logo } from '@shared/ui';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Link } from 'react-router';
import { useCollapsed } from '../model/useCollapsed';
import { useSections } from '../model/useSections';
import { WaitingMark } from './WaitingMark';

/** The computer's menu: the five sections, written out on the left. It can be narrowed to its icons. */
export function SideNav() {
  const sections = useSections();
  const [collapsed, toggleCollapsed] = useCollapsed();

  return (
    <div
      className={cn(
        'hidden shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 lg:flex',
        collapsed ? 'w-16' : 'w-52',
      )}
    >
      <div className={cn('flex h-14 shrink-0 items-center px-4', collapsed && 'justify-center px-0')}>
        <Link to={paths.home} className="rounded-lg" aria-label={`${APP_NAME} ana sayfa`}>
          <Logo collapsed={collapsed} />
        </Link>
      </div>
      <nav aria-label="Ana menü" className={cn('flex-1 overflow-y-auto py-2', collapsed ? 'px-2' : 'px-3')}>
        <ul className="space-y-1">
          {sections.map((section) => (
            <li key={section.id}>
              <Link
                to={section.to}
                aria-current={section.isCurrent ? 'page' : undefined}
                title={collapsed ? section.label : undefined}
                className={cn(
                  'relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors',
                  collapsed && 'justify-center px-0',
                  section.isCurrent
                    ? 'bg-primary-muted font-semibold text-primary'
                    : 'text-fg-muted hover:bg-surface-hover hover:text-fg',
                )}
              >
                <section.icon className="size-5 shrink-0" aria-hidden />
                <span className={cn('min-w-0 flex-1 truncate', collapsed && 'sr-only')}>{section.label}</span>
                <WaitingMark waiting={section.waiting} floating={collapsed} />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className={cn('flex shrink-0 px-3 py-3', collapsed ? 'justify-center px-0' : 'justify-end')}>
        <IconButton
          icon={collapsed ? PanelLeftOpen : PanelLeftClose}
          label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
          size="sm"
          onClick={toggleCollapsed}
        />
      </div>
    </div>
  );
}
