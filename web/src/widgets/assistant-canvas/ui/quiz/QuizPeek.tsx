import type { AssistantMessage } from '@entities/assistant';
import { quizPath } from '@shared/config';
import { Peek } from '@shared/ui';
import { Maximize2 } from 'lucide-react';
import { Link } from 'react-router';
import { LiveQuizScreen, QuizScreen } from './QuizScreen';

/**
 * The live quiz over the conversation, as the documents' center peek: large
 * and centered, a map of its questions beside it, the chat dimmed behind;
 * "Sayfa olarak aç" makes it the page. Half-solved answers carry over to the
 * canvas and the page (they are one attempt).
 */
export function QuizPeek({
  messageId,
  answers,
  onClose,
}: {
  messageId: string | null;
  /** The conversation's answers: the quiz is read from them when it is one of them. */
  answers?: readonly AssistantMessage[];
  onClose: () => void;
}) {
  const live = messageId ? answers?.find((message) => message.id === messageId && message.canvas?.kind === 'quiz') : undefined;
  return (
    <Peek
      open={messageId !== null}
      onClose={onClose}
      title="Canlı sınav"
      leading={
        messageId ? (
          <Link
            to={quizPath(messageId)}
            title="Sayfa olarak aç"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-fg-muted hover:bg-surface-hover hover:text-fg"
          >
            <Maximize2 className="size-3.5" aria-hidden />
            Sayfa olarak aç
          </Link>
        ) : null
      }
      label={<span className="hidden sm:inline">Canlı sınav · cevapların tuvalle ortak · Esc ile kapanır</span>}
    >
      {messageId ? live ? <LiveQuizScreen key={messageId} message={live} /> : <QuizScreen key={messageId} messageId={messageId} variant="peek" /> : null}
    </Peek>
  );
}
