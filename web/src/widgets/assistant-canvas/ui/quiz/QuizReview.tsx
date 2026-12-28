import type { QuizArtifact } from '@contracts/assistant.contract';
import { useQuizCards, useQuizMistakes } from '@entities/assistant';
import { useModuleOpen, useProfile } from '@entities/profile';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, ProgressBar } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { BookX, CircleCheck, CircleX, Layers, RotateCcw, Trophy } from 'lucide-react';
import { useState } from 'react';
import type { QuizNote } from '@entities/note';
import { LETTER } from '../../model/useQuizAttempt';
import { QuestionNote, QuizNotesPanel } from './QuizNotes';

/**
 * With Kartlar' "Otomatik kart" off, a quiz's wrong answers stay off Kartlar
 * until the student asks: one button, once per quiz. Each becomes its
 * open-ended twin — other numbers, no options — so the old answer cannot be
 * recalled by its look; a long calculation becomes a "which method, first
 * step?" card.
 */
function WrongToCards({ messageId, wrong }: { messageId: string; wrong: number }) {
  const profile = useProfile();
  const cardsOpen = useModuleOpen('cards');
  const toCards = useQuizCards();
  const [done, setDone] = useState(false);
  if (!cardsOpen || wrong === 0 || done || profile.data?.cardsFromMistakes !== false) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-muted px-3 py-2">
      <p className="min-w-0 flex-1 text-xs text-fg-muted">
        {toCards.isPending
          ? 'Yanlışların şıksız ikiz sorulara çevriliyor (sayılar değişir, cevap ezberlenmez)…'
          : 'Otomatik kart kapalı: yanlış yaptığın sorular Kartlar’a eklenmedi.'}
      </p>
      <Button
        size="sm"
        variant="secondary"
        icon={Layers}
        loading={toCards.isPending}
        onClick={() =>
          toCards.mutate(messageId, {
            onSuccess: (response) => {
              setDone(true);
              showToast(
                response.cardsAdded > 0 ? `${response.cardsAdded} ikiz soru Kartlar’a eklendi.` : 'Bu sorular zaten Kartlar’da (ya da kart yazılamadı).',
                response.cardsAdded > 0 ? 'success' : 'info',
              );
            },
            onError: (error) => showToast(describeError(error).message, 'danger'),
          })
        }
      >
        Yanlışları karta çevir ({wrong})
      </Button>
    </div>
  );
}

/**
 * "Yanlışları hata defterine yaz": each wrong answer becomes a concrete entry
 * — the question and what was answered, the key and why as its "Doğrusu" —
 * the kind of entry a vague "integralde zorlandım" never was. Once per quiz.
 */
function WrongToMistakes({ messageId, wrong }: { messageId: string; wrong: number }) {
  const bookOpen = useModuleOpen('notebook');
  const toMistakes = useQuizMistakes();
  const [done, setDone] = useState(false);
  if (!bookOpen || wrong === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-muted px-3 py-2">
      <p className="min-w-0 flex-1 text-xs text-fg-muted">
        {done ? 'Yanlışların hata defterinde; doğrusu da yanında.' : 'Yanlışların, doğrusu ve nedeniyle hata defterine yazılsın mı?'}
      </p>
      {done ? null : (
        <Button
          size="sm"
          variant="secondary"
          icon={BookX}
          loading={toMistakes.isPending}
          onClick={() =>
            toMistakes.mutate(messageId, {
              onSuccess: (response) => {
                setDone(true);
                showToast(
                  response.mistakesAdded > 0 ? `${response.mistakesAdded} yanlış hata defterine yazıldı.` : 'Bu yanlışlar zaten hata defterinde.',
                  'success',
                );
              },
              onError: (error) => showToast(describeError(error).message, 'danger'),
            })
          }
        >
          Yanlışları hata defterine yaz ({wrong})
        </Button>
      )}
    </div>
  );
}

/**
 * A finished quiz: the score, topic by topic, the student's notes all
 * together (and on to the assistant), and every question with its key and
 * its note — still open for one more line now that the key is in sight.
 */
export function QuizReview({
  threadId,
  messageId,
  artifact,
  result,
  onRestart,
  large = false,
  notes = null,
}: {
  threadId: string;
  messageId: string;
  artifact: QuizArtifact;
  result: NonNullable<QuizArtifact['result']>;
  onRestart: (() => void) | null;
  /** The peek and the quiz's page: roomier type. */
  large?: boolean;
  /** The notes written on the quiz's questions; null until they are read. */
  notes?: readonly QuizNote[] | null;
}) {
  const noteOf = new Map((notes ?? []).map((note) => [note.questionId, note.body]));
  const showQuestion = (questionId: string) =>
    document.getElementById(`quiz-review-${questionId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const answerOf = new Map(result.answers.map((answer) => [answer.questionId, answer]));
  const ratio = result.total > 0 ? result.correct / result.total : 0;
  const wrong = result.answers.filter((answer) => !answer.correct).length;
  const titleOf = (topicId: string) => artifact.parts.find((part) => part.topicId === topicId);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4 rounded-xl border border-border bg-linear-to-br from-primary-muted/60 to-surface p-4">
        <span className={cn('inline-flex size-14 items-center justify-center rounded-2xl text-xl font-bold', ratio >= 0.6 ? 'bg-success text-on-primary' : 'bg-warning text-on-primary')}>
          <Trophy className="size-7" aria-hidden />
        </span>
        <div>
          <p className="text-2xl font-semibold text-fg tabular-nums">
            {result.correct}/{result.total} <span className="text-sm font-normal text-fg-muted">doğru · %{Math.round(ratio * 100)}</span>
          </p>
          <p className="text-sm text-fg-muted">
            {result.recorded === 'quiz_task'
              ? 'Sonuç görevine işlendi; tekrar takvimi güncellendi (Geçmiş\'ten geri alınabilir).'
              : result.recorded === 'mixed_set'
                ? 'Konu konu sonuç sete işlendi; %60 altındaki konular yarın tekrar gelir.'
                : 'Bir göreve bağlı değildi; sonuç yalnızca burada.'}
          </p>
        </div>
      </div>
      {notes && notes.length > 0 ? (
        <QuizNotesPanel threadId={threadId} messageId={messageId} artifact={artifact} notes={notes} onGoTo={showQuestion} compact={!large} />
      ) : null}
      <WrongToMistakes messageId={messageId} wrong={wrong} />
      <WrongToCards messageId={messageId} wrong={wrong} />
      {result.byTopic.length > 1 ? (
        <div className="space-y-2">
          {result.byTopic.map((topic) => {
            const part = titleOf(topic.topicId);
            const share = topic.total ? topic.correct / topic.total : 0;
            return (
              <div key={topic.topicId} className="flex items-center gap-3 text-sm">
                <span className="w-40 truncate text-fg">
                  {part ? <span className="mr-1 font-semibold text-primary">{part.letter}</span> : null}
                  {part?.title ?? 'Konu'}
                </span>
                <ProgressBar value={share} tone={share < 0.6 ? 'danger' : 'success'} label={`${part?.title ?? 'Konu'} isabeti`} className="flex-1" />
                <span className={cn('w-16 text-right tabular-nums', share < 0.6 ? 'text-danger' : 'text-success')}>
                  {topic.correct}/{topic.total}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
      <ol className={large ? 'space-y-4' : 'space-y-3'}>
        {artifact.questions.map((question, index) => {
          const answer = answerOf.get(question.id);
          return (
            <li key={question.id} id={`quiz-review-${question.id}`} className={cn('rounded-xl border border-border', large ? 'p-4' : 'p-3')}>
              <div className="mb-2 flex items-center gap-2 text-xs text-fg-muted">
                {answer?.correct ? <CircleCheck className="size-4 text-success" aria-hidden /> : <CircleX className="size-4 text-danger" aria-hidden />}
                <span className="font-medium">Soru {index + 1}</span>
                {question.letter ? <Badge className="h-5 px-2 text-xs">{question.letter}</Badge> : null}
              </div>
              <div className={large ? 'text-sm leading-relaxed' : undefined}>
                <Markdown compact={!large}>{question.prompt}</Markdown>
              </div>
              {question.choices.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {question.choices.map((choice, choiceIndex) => (
                    <li
                      key={choiceIndex}
                      className={cn(
                        'flex gap-2 rounded-lg px-3 py-2 text-sm',
                        choiceIndex === question.answerIndex ? 'bg-success-muted text-fg' : choiceIndex === answer?.choiceIndex ? 'bg-danger-muted text-fg' : 'text-fg-muted',
                      )}
                    >
                      <span className="font-semibold">{LETTER[choiceIndex]})</span>
                      <Markdown compact className="min-w-0 flex-1">
                        {choice}
                      </Markdown>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mt-2 rounded-lg bg-success-muted/60 px-3 py-2 text-sm text-fg">
                  <span className="font-medium">Cevap:</span>
                  <Markdown compact>{question.answer}</Markdown>
                </div>
              )}
              {question.explanation ? (
                <div className="mt-2 border-l-2 border-primary/40 pl-3 text-xs text-fg-muted">
                  <Markdown compact>{question.explanation}</Markdown>
                </div>
              ) : null}
              {notes ? (
                <div className="mt-3">
                  <QuestionNote messageId={messageId} quizId={artifact.id} questionId={question.id} saved={noteOf.get(question.id) ?? null} compact />
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {onRestart ? (
        <Button variant="ghost" icon={RotateCcw} onClick={onRestart}>
          Yeniden çöz (kaydedilmez)
        </Button>
      ) : null}
    </div>
  );
}
