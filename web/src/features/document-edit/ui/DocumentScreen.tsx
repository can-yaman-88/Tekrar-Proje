import { type AssistantDocument, useAssistantDocument } from '@entities/assistant';
import { describeError } from '@shared/lib/errors';
import { ErrorState, Skeleton } from '@shared/ui';
import { useDocumentEditor } from '../model/useDocumentEditor';
import { DocumentWorkspace } from './DocumentWorkspace';

function Loaded({ doc, variant }: { doc: AssistantDocument; variant: 'page' | 'peek' }) {
  return <DocumentWorkspace editor={useDocumentEditor(doc)} variant={variant} />;
}

export function DocumentSkeleton({ variant }: { variant: 'page' | 'peek' }) {
  return (
    <div className={variant === 'peek' ? 'space-y-4 px-4 py-5 sm:px-8 sm:py-7' : 'space-y-4'} aria-busy>
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-9 w-2/3" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Skeleton className="h-[50dvh] w-full rounded-xl" />
        <div className="space-y-3">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    </div>
  );
}

/** A document the assistant wrote, loaded by its answer's id — for its page and for the center peek. */
export function DocumentScreen({ messageId, variant }: { messageId: string; variant: 'page' | 'peek' }) {
  const query = useAssistantDocument(messageId);
  if (query.isPending) return <DocumentSkeleton variant={variant} />;
  if (query.isError) {
    const error = describeError(query.error);
    return (
      <div className={variant === 'peek' ? 'p-6' : undefined}>
        <ErrorState title={error.title} message={error.message} action={{ label: 'Tekrar dene', onClick: () => void query.refetch() }} />
      </div>
    );
  }
  if (!query.data) {
    return (
      <div className={variant === 'peek' ? 'p-6' : undefined}>
        <ErrorState title="Belge bulunamadı" message="Bu cevabın bir belgesi yok ya da sohbet silinmiş." />
      </div>
    );
  }
  // Keyed by the answer: another document starts with a fresh form.
  return <Loaded key={query.data.messageId} doc={query.data} variant={variant} />;
}
