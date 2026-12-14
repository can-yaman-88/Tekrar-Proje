import { usePendingApprovals, useStudentQuestions } from '@entities/outside-ai';
import { useHiddenModules } from '@entities/profile';
import { selectUserEmail, selectUserId, useSessionStore } from '@entities/session';
import { useSetupGuide } from '@entities/setup-guide';
import { isHiddenPath, paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Avatar, IconButton, Logo } from '@shared/ui';
import { ListChecks, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { Link } from 'react-router';
import { FOOTER_NAV, MAIN_NAV } from '../model/navigation';
import { SidebarLink } from './SidebarLink';

interface SidebarContentProps {
  collapsed: boolean;
  /** Desktop: switch between icons only and full width. */
  onToggleCollapsed?: () => void;
  /** Drawer: close it (the × button, and after following a link). */
  onClose?: () => void;
}

export function SidebarContent({ collapsed, onToggleCollapsed, onClose }: SidebarContentProps) {
  const email = useSessionStore(selectUserEmail);
  const userId = useSessionStore(selectUserId);
  const questions = useStudentQuestions(userId !== null);
  const openQuestions = (questions.data ?? []).filter((row) => row.answeredAt === null);
  const hasUrgent = openQuestions.some((row) => row.urgent);
  // Dış Asistan: approvals outside AIs left and their open questions.
  const pending = usePendingApprovals(userId !== null);
  const outsideWaiting = (pending.data?.filter((item) => !item.expired).length ?? 0) + openQuestions.length;
  // Modül kapatma: the parts the student hid leave the menu; a section left empty goes with them.
  const hidden = useHiddenModules();
  const sections = MAIN_NAV.map((section) => ({
    ...section,
    items: section.items.filter((item) => !isHiddenPath(item.to, hidden)),
  })).filter((section) => section.items.length > 0);
  // Kurulum sits on top until every first step is done or skipped (or the list is closed).
  const setup = useSetupGuide();
  const setupLeft = setup.shown && setup.progress ? setup.progress.total - setup.progress.finished : 0;

  return (
    <div className="flex h-full flex-col">
      <div className={cn('flex h-14 shrink-0 items-center gap-2 px-4', collapsed && 'justify-center px-0')}>
        <Link to={paths.home} onClick={onClose} className="rounded-lg" aria-label="Tekrar ana sayfa">
          <Logo collapsed={collapsed} />
        </Link>
        {onClose ? <IconButton icon={X} label="Menüyü kapat" size="sm" className="ml-auto" onClick={onClose} /> : null}
      </div>

      <nav aria-label="Ana gezinme" className={cn('flex-1 overflow-y-auto px-3 py-2', collapsed && 'px-2')}>
        {setupLeft > 0 ? (
          <ul className="mb-4">
            <li>
              <SidebarLink
                item={{ to: paths.setup, label: 'Kurulum', icon: ListChecks }}
                collapsed={collapsed}
                onNavigate={onClose}
                badge={setupLeft}
                badgeLabel="adım kaldı"
              />
            </li>
          </ul>
        ) : null}
        {sections.map((section) => (
          <div key={section.title} className="mb-4">
            {collapsed ? (
              <div className="mx-2 mb-2 h-px bg-border" aria-hidden />
            ) : (
              <p className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase">
                {section.title}
              </p>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => (
                <li key={item.to}>
                  <SidebarLink
                    item={item}
                    collapsed={collapsed}
                    onNavigate={onClose}
                    badge={
                      item.to === paths.home
                        ? openQuestions.length
                        : item.to === paths.outsideAssistant
                          ? outsideWaiting
                          : undefined
                    }
                    badgeTone={hasUrgent ? 'warning' : 'primary'}
                    badgeLabel={item.to === paths.outsideAssistant ? 'bekleyen iş' : 'açık soru'}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className={cn('shrink-0 space-y-0.5 border-t border-border px-3 py-3', collapsed && 'px-2')}>
        <ul className="space-y-0.5">
          {FOOTER_NAV.map((item) => (
            <li key={item.to}>
              <SidebarLink item={item} collapsed={collapsed} onNavigate={onClose} />
            </li>
          ))}
        </ul>
        <div className={cn('flex items-center gap-2.5 px-1.5 pt-2', collapsed && 'flex-col px-0')}>
          <Avatar email={email} />
          {collapsed ? null : (
            <p className="min-w-0 flex-1 truncate text-[13px] text-fg-muted" title={email ?? undefined}>
              {email}
            </p>
          )}
          {onToggleCollapsed ? (
            <IconButton
              icon={collapsed ? PanelLeftOpen : PanelLeftClose}
              label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
              size="sm"
              onClick={onToggleCollapsed}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
