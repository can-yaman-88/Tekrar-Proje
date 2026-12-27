import type { QuizArtifact } from '@contracts/assistant.contract';
import type { IsoDate } from '@contracts/enums.contract';
import type { Mentionables } from '@entities/assistant';
import { SaveDocumentPdf } from '@features/document-edit';
import { assistantThreadPath, filePath, taskPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { IconButton } from '@shared/ui';
import { CheckCircle2, ClipboardList, Maximize2, MessagesSquare } from 'lucide-react';
import { Link } from 'react-router';
import { type QuizLayout, QuizSolver } from './QuizSolver';

export type QuizVariant = 'canvas' | 'peek' | 'page';

/** "Gauss yasası", "A Gauss · B Akı": what the quiz is on, from the topics the app knows. */
function topicsLine(artifact: QuizArtifact, mentionables: Mentionables | undefined): string | null {
  if (artifact.parts.length > 0) return artifact.parts.map((part) => `${part.letter} ${part.title}`).join(' · ');
  const ids = [...new Set(artifact.questions.map((question) => question.topicId))];
  const titles = ids.flatMap((id) => {
    const topic = mentionables?.topics.find((row) => row.id === id);
    if (!topic) return [];
    const course = mentionables?.courses.find((row) => row.id === topic.courseId);
    return [course ? `${course.name} › ${topic.title}` : topic.title];
  });
  return titles.length > 0 ? titles.join(' · ') : null;
}

/**
 * A canvas quiz with its title, what it is on and where it goes, solved —
 * narrow on the canvas, full size in the center peek and on its own page.
 * The attempt is one and the same in all three (useQuizAttempt).
 */
export function QuizWorkspace({
  threadId,
  today,
  messageId,
  artifact,
  mentionables,
  variant,
  onExpand,
  thread = null,
}: {
  threadId: string;
  today: IsoDate;
  messageId: string;
  artifact: QuizArtifact;
  mentionables: Mentionables | undefined;
  variant: QuizVariant;
  /** The canvas: "Büyük pencerede aç". */
  onExpand?: () => void;
  /** The quiz's page: the conversation it came from, to go back to. */
  thread?: { id: string; title: string | null } | null;
}) {
  const wide = variant !== 'canvas';
  const layout: QuizLayout = wide ? 'wide' : 'canvas';
  const topics = topicsLine(artifact, mentionables);
  const task = artifact.taskId ? (mentionables?.tasks.find((row) => row.id === artifact.taskId) ?? null) : null;
  const side = artifact.result ? (
    <SaveDocumentPdf threadId={threadId} messageId={messageId} artifact={artifact} mentionables={mentionables} compact={wide} />
  ) : null;

  return (
    <div className={cn(wide ? 'space-y-6' : 'space-y-4', variant === 'peek' && 'px-4 py-4 sm:px-8 sm:py-7')}>
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-fg-muted uppercase">
            {artifact.mode === 'mixed_set' ? 'Karışık tekrar seti' : 'Mini sınav'} · {artifact.questions.length} soru
          </p>
          {wide ? (
            <h1 className="mt-1 text-2xl font-semibold tracking-tight break-words text-fg sm:text-2xl">{artifact.title}</h1>
          ) : (
            <h2 className="text-lg font-semibold tracking-tight text-fg">{artifact.title}</h2>
          )}
          {wide && (topics || artifact.taskId || thread) ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted">
              {topics ? <span className="min-w-0">{topics}</span> : null}
              {artifact.taskId ? (
                <Link to={taskPath(artifact.taskId)} className="inline-flex items-center gap-1 font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                  <ClipboardList className="size-3.5" aria-hidden />
                  {task ? task.title : 'Bağlı görev'}
                </Link>
              ) : null}
              {thread ? (
                <Link to={assistantThreadPath(thread.id)} className="inline-flex items-center gap-1 font-medium text-fg-muted hover:text-fg hover:underline">
                  <MessagesSquare className="size-3.5" aria-hidden />
                  {thread.title ?? 'Sohbet'}
                </Link>
              ) : null}
            </div>
          ) : null}
          {artifact.savedAttachmentId && !artifact.result ? (
            <p className="mt-2 flex items-center gap-2 text-xs text-success">
              <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
              <span>
                Cevap anahtarıyla PDF olarak eklere kaydedildi.{' '}
                <Link to={filePath(artifact.savedAttachmentId)} className="font-medium underline-offset-2 hover:underline">
                  Dosyayı aç
                </Link>
              </span>
            </p>
          ) : null}
        </div>
        {onExpand ? <IconButton icon={Maximize2} size="sm" label="Büyük pencerede aç" onClick={onExpand} /> : null}
      </header>
      <QuizSolver key={artifact.id} threadId={threadId} today={today} messageId={messageId} artifact={artifact} layout={layout} side={side} />
    </div>
  );
}
