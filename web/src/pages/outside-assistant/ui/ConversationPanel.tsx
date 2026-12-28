import { APP } from '@domain/app-name';
import { durationText, type OutsideConversation, type OutsideLogEntry, timeOf } from '@entities/outside-ai';
import { assistantThreadPath } from '@shared/config';
import { Button, EmptyState, Spinner } from '@shared/ui';
import { ArrowLeft, MessagesSquare, Plug, Radio } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { LogEntryItem } from './LogEntryItem';

export interface ConversationPanelProps {
  conversation: OutsideConversation;
  loading: boolean;
  onBack: () => void;
  onOpen: (entry: OutsideLogEntry) => void;
  onToggleRead: (entry: OutsideLogEntry) => void;
  onTogglePin: (entry: OutsideLogEntry) => void;
  onRemove: (entry: OutsideLogEntry) => void;
}

/**
 * One outside AI conversation, followed live: its calls as steps in the order
 * they happened, the newest one open. This is what the old live canvas became —
 * a tab left open beside the AI's chat reads like a running account of its work.
 */
export function ConversationPanel({ conversation, loading, onBack, onOpen, onToggleRead, onTogglePin, onRemove }: ConversationPanelProps) {
  const { entries, summary } = conversation;
  const newest = entries[entries.length - 1];
  const endRef = useRef<HTMLDivElement>(null);
  // A new step scrolls into view, the way a chat does.
  useEffect(() => {
    if (entries.length > 0) endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [entries.length]);

  const span =
    conversation.startedAt && conversation.lastAt
      ? timeOf(conversation.startedAt) === timeOf(conversation.lastAt)
        ? timeOf(conversation.startedAt)
        : `${timeOf(conversation.startedAt)}–${timeOf(conversation.lastAt)}`
      : null;
  const totalMs = entries.reduce((sum, entry) => sum + (entry.durationMs ?? 0), 0);

  return (
    <section aria-label={`${conversation.client} ile konuşma`} className="space-y-3">
      <div className="rounded-2xl border border-primary/40 bg-primary-muted/30 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onBack}>
            Tüm günlük
          </Button>
          <span className="ml-auto flex items-center gap-2 text-xs text-fg-muted">
            {conversation.running ? (
              <>
                <Radio className="size-3.5 animate-pulse text-fg-muted" aria-hidden /> Şu an çalışıyor
              </>
            ) : (
              'Canlı izleniyor'
            )}
          </span>
        </div>
        <h2 className="mt-2 flex items-center gap-2 text-lg font-semibold text-fg">
          <Plug className="size-4 text-fg-muted" aria-hidden /> {conversation.client} ile konuşma
        </h2>
        <p className="mt-0.5 text-xs text-fg-muted">
          {entries.length === 0
            ? 'Yapay zekâ ilk adımını attığında burada belirir. Bu sekmeyi açık bırakabilirsin.'
            : [
                span,
                `${summary.total} adım`,
                summary.changes > 0 ? `${summary.changes} değişiklik` : 'yalnızca okudu',
                summary.failed > 0 ? `${summary.failed} hata` : null,
                durationText(totalMs) ? `toplam ${durationText(totalMs)}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
        </p>
        <Link
          to={assistantThreadPath(conversation.threadId, conversation.messageId)}
          className="mt-2 inline-flex items-center gap-2 text-xs text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
        >
          <MessagesSquare className="size-3.5" aria-hidden /> Yazdıklarını sohbet olarak gör
        </Link>
      </div>

      {loading ? (
        <div className="flex justify-center py-8">
          <Spinner className="size-5" />
        </div>
      ) : entries.length === 0 ? (
        <EmptyState icon={Plug} title="Henüz adım yok" message={`Yapay zekâ ${APP.at} bir şey yaptığı anda bu listeye eklenir.`} />
      ) : (
        <ol className="space-y-2" aria-label="Adımlar, ilk yapılan üstte">
          {entries.map((entry) => (
            <LogEntryItem
              key={entry.key}
              entry={entry}
              showClient={false}
              showWatch={false}
              defaultOpen={entry.key === newest?.key}
              selecting={false}
              selected={false}
              onToggleSelected={() => undefined}
              onOpen={() => onOpen(entry)}
              onToggleRead={() => onToggleRead(entry)}
              onTogglePin={() => onTogglePin(entry)}
              onRemove={() => onRemove(entry)}
            />
          ))}
        </ol>
      )}
      <div ref={endRef} />
    </section>
  );
}
