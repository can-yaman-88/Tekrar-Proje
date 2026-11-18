import { type AssistantMessage, useAssistantQuiz, useMentionables } from '@entities/assistant';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { ErrorState, Skeleton } from '@shared/ui';
import { QuizWorkspace } from './QuizWorkspace';

export function QuizSkeleton({ variant }: { variant: 'page' | 'peek' }) {
  return (
    <div className={variant === 'peek' ? 'space-y-4 px-4 py-5 sm:px-8 sm:py-7' : 'space-y-4'} aria-busy>
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-9 w-2/3" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Skeleton className="h-[45dvh] w-full rounded-xl" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </div>
    </div>
  );
}

/** A canvas quiz loaded by its answer's id — for its page, and for a peek away from its conversation. */
export function QuizScreen({ messageId, variant }: { messageId: string; variant: 'page' | 'peek' }) {
  const today = useToday();
  const query = useAssistantQuiz(messageId);
  const mentionables = useMentionables(today);
  if (query.isPending) return <QuizSkeleton variant={variant} />;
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
        <ErrorState title="Sınav bulunamadı" message="Bu cevabın bir sınavı yok ya da sohbet silinmiş." />
      </div>
    );
  }
  const quiz = query.data;
  return (
    <QuizWorkspace
      threadId={quiz.threadId}
      today={today}
      messageId={quiz.messageId}
      artifact={quiz.artifact}
      mentionables={mentionables.data}
      variant={variant}
      thread={variant === 'page' ? { id: quiz.threadId, title: quiz.threadTitle } : null}
    />
  );
}

/** In the conversation the quiz is in: the very answer the canvas shows, so both stay one. */
export function LiveQuizScreen({ message }: { message: AssistantMessage }) {
  const today = useToday();
  const mentionables = useMentionables(today);
  if (message.canvas?.kind !== 'quiz') return <QuizScreen messageId={message.id} variant="peek" />;
  return (
    <QuizWorkspace
      threadId={message.threadId}
      today={today}
      messageId={message.id}
      artifact={message.canvas}
      mentionables={mentionables.data}
      variant="peek"
    />
  );
}
