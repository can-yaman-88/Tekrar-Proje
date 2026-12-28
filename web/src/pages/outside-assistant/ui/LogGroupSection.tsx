import type { OutsideLogGroup } from '@entities/outside-ai';
import { assistantThreadPath, outsideConversationPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Badge } from '@shared/ui';
import { ChevronDown, MessagesSquare, ScrollText } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';

export interface LogGroupSectionProps {
  group: OutsideLogGroup;
  /** Shows the links to follow the conversation and open its chat. */
  conversationLinks: boolean;
  /** Opens with its rows showing; conversations start closed, like a row's steps. */
  defaultOpen: boolean;
  /** Keeps it open whatever the student chose, while a search is typed. */
  forceOpen: boolean;
  children: ReactNode;
}

/**
 * A group of the log (one conversation, one day or the pinned rows) with a
 * header that opens and closes it, so a long log reads as a list of
 * conversations first and the rows of one only when the student opens it.
 */
export function LogGroupSection({ group, conversationLinks, defaultOpen, forceOpen, children }: LogGroupSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const shown = open || forceOpen;
  const unread = group.entries.filter((entry) => !entry.read).length;
  const failed = group.entries.filter((entry) => entry.status === 'failed').length;
  const cards = group.entries.reduce((sum, entry) => sum + entry.cardCount, 0);
  const bodyId = `log-group-${group.key}`;

  return (
    <section aria-label={group.title} className="rounded-xl border border-border bg-surface-muted/30">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 p-2 sm:p-3">
        <button
          type="button"
          onClick={() => setOpen(!shown)}
          aria-expanded={shown}
          aria-controls={bodyId}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-0.5 text-left focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none"
        >
          <ChevronDown
            className={cn('size-4 shrink-0 text-fg-muted transition-transform', !shown && '-rotate-90')}
            aria-hidden
          />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={cn('text-sm text-fg', unread > 0 ? 'font-semibold' : 'font-medium')}>{group.title}</span>
              {unread > 0 ? <Badge tone="primary">{unread} yeni</Badge> : null}
              {failed > 0 ? <Badge tone="danger">{failed} hata</Badge> : null}
            </span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
              <span>{group.entries.length} işlem</span>
              {cards > 0 ? <span>· {cards} kart</span> : null}
              {group.subtitle ? <span className="min-w-0 truncate">· {group.subtitle}</span> : null}
            </span>
          </span>
        </button>
        {conversationLinks && group.threadId ? (
          <span className="flex items-center gap-3 pr-1">
            <Link
              to={outsideConversationPath(group.threadId, group.sessionId)}
              className="inline-flex items-center gap-1 text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
            >
              <ScrollText className="size-3.5" aria-hidden /> İzle
            </Link>
            <Link
              to={assistantThreadPath(group.threadId, group.messageId)}
              className="inline-flex items-center gap-1 text-xs text-fg-muted hover:text-fg hover:underline"
            >
              <MessagesSquare className="size-3.5" aria-hidden /> Sohbeti aç
            </Link>
          </span>
        ) : null}
      </div>
      {shown ? (
        <ul id={bodyId} className="space-y-2 border-t border-border p-2 sm:p-3">
          {children}
        </ul>
      ) : null}
    </section>
  );
}
