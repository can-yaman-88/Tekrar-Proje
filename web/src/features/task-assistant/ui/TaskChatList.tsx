import type { AssistantThread } from '@entities/assistant';
import { assistantThreadPath } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { IconButton, Menu, MenuItem, Spinner } from '@shared/ui';
import { ExternalLink, MessageSquareText, MoreHorizontal, Unlink } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { lastActiveLabel } from '../domain/lastActive';
import type { TaskChatsController } from '../model/useTaskChats';

function ChatRow({ thread, busy, onUnlink }: { thread: AssistantThread; busy: boolean; onUnlink: () => void }) {
  const today = useToday();
  const navigate = useNavigate();
  const meta = ['Asistan sohbeti', busy ? 'cevap yazılıyor…' : lastActiveLabel(thread.lastMessageAt, today)];
  if (thread.archivedAt) meta.push('arşivde');
  return (
    <li className="group flex items-center gap-1.5">
      <Link
        to={assistantThreadPath(thread.id)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-surface-hover"
      >
        <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary-muted text-primary">
          <MessageSquareText className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-medium text-fg">{thread.title}</span>
          <span className="block truncate text-xs text-fg-muted">{meta.join(' · ')}</span>
        </span>
        {busy ? <Spinner className="text-primary" label="Cevap yazılıyor" /> : null}
      </Link>
      <Menu
        label={`${thread.title} için seçenekler`}
        trigger={(props) => (
          <IconButton
            {...props}
            icon={MoreHorizontal}
            size="sm"
            label={`${thread.title} için seçenekler`}
            className="opacity-70 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
          />
        )}
      >
        <MenuItem icon={ExternalLink} onSelect={() => navigate(assistantThreadPath(thread.id))}>
          Sohbeti aç
        </MenuItem>
        <MenuItem icon={Unlink} onSelect={onUnlink}>
          Görevden ayır
        </MenuItem>
      </Menu>
    </li>
  );
}

/** The task's conversations, as a part of its "Ekler". Nothing while there are none. */
export function TaskChatList({ chats }: { chats: TaskChatsController }) {
  if (chats.threads.length === 0) return null;
  return (
    <section aria-label="Asistan sohbetleri">
      <h3 className="px-2 pb-1 text-xs font-medium text-fg-muted">Asistan sohbetleri</h3>
      <ul className="space-y-0.5">
        {chats.threads.map((thread) => (
          <ChatRow key={thread.id} thread={thread} busy={chats.busyIds.has(thread.id)} onUnlink={() => chats.unlink(thread)} />
        ))}
      </ul>
    </section>
  );
}
