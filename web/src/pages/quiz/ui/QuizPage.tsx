import { QuizScreen } from '@widgets/assistant-canvas';
import { paths } from '@shared/config';
import { ArrowLeft } from 'lucide-react';
import { useLocation, useNavigate, useParams } from 'react-router';

function BackLink() {
  const navigate = useNavigate();
  const location = useLocation();
  // Came from the chat or a file: back there; opened directly: the assistant.
  const canGoBack = location.key !== 'default';
  return (
    <button
      type="button"
      onClick={() => void (canGoBack ? navigate(-1) : navigate(paths.assistant))}
      className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-fg-muted hover:text-fg"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {canGoBack ? 'Geri' : 'Asistan'}
    </button>
  );
}

/** A live quiz the assistant wrote — a mini sınav or a mixed set — solved on its own page. */
export function QuizPage() {
  const { messageId = '' } = useParams<{ messageId: string }>();
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
      <BackLink />
      <QuizScreen key={messageId} messageId={messageId} variant="page" />
    </div>
  );
}
