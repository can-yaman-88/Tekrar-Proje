import { documentPath } from '@shared/config';
import { Peek } from '@shared/ui';
import { Maximize2 } from 'lucide-react';
import { Link } from 'react-router';
import { DocumentScreen } from './DocumentScreen';

/**
 * The document over the conversation, as Notion's center peek: large and
 * centered, the chat dimmed behind it; "Sayfa olarak aç" makes it the page.
 */
export function DocumentPeek({ messageId, onClose }: { messageId: string | null; onClose: () => void }) {
  return (
    <Peek
      open={messageId !== null}
      onClose={onClose}
      title="Belge"
      leading={
        messageId ? (
          <Link
            to={documentPath(messageId)}
            title="Sayfa olarak aç"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <Maximize2 className="size-3.5" aria-hidden />
            Sayfa olarak aç
          </Link>
        ) : null
      }
      label={<span className="hidden sm:inline">Asistanın belgesi · Esc ile kapanır</span>}
    >
      {messageId ? <DocumentScreen key={messageId} messageId={messageId} variant="peek" /> : null}
    </Peek>
  );
}
