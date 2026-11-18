import type { QuizArtifact } from '@contracts/assistant.contract';
import type { IsoDate } from '@contracts/enums.contract';
import { useQuizResult } from '@entities/assistant';
import { type QuizNote, useQuizNotes } from '@entities/note';
import { cn } from '@shared/lib/cn';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, ProgressBar } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { ArrowLeft, ArrowRight, Check, CircleX, Eye, Flag, Keyboard } from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { isAnswered, LETTER, type QuizAttempt, useQuizAttempt } from '../../model/useQuizAttempt';
import { QuestionNote, QuizNotesPanel } from './QuizNotes';
import { QuizReview } from './QuizReview';

export type QuizLayout = 'canvas' | 'wide';

/**
 * Keys belong to the quiz unless the student is typing, or a dialog other
 * than the peek the quiz sits in (a confirm, say) is on top.
 */
function keyIsOurs(event: KeyboardEvent, root: HTMLElement | null): boolean {
  if (!root || event.ctrlKey || event.metaKey || event.altKey) return false;
  const target = event.target as HTMLElement | null;
  if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return false;
  const dialogs = document.querySelectorAll('dialog[open]');
  const top = dialogs[dialogs.length - 1];
  return !top || top.contains(root);
}

/** The question being solved: its prompt, and its choices or the open answer with its key. */
function QuestionCard({ artifact, attempt, large }: { artifact: QuizArtifact; attempt: QuizAttempt; large: boolean }) {
  const { question, draft, update } = attempt;
  if (!question) return null;
  const multiple = question.choices.length > 0 && question.answerIndex !== null;
  const part = question.letter ? artifact.parts.find((item) => item.letter === question.letter) : undefined;

  return (
    <div className={cn('rounded-xl border border-border bg-surface shadow-soft', large ? 'p-5 sm:p-7' : 'p-4')}>
      <div className={cn('flex items-center justify-between text-xs text-fg-muted', large ? 'mb-3' : 'mb-2')}>
        <span className="font-semibold">
          Soru {attempt.index + 1} / {attempt.total}
        </span>
        {question.letter ? <Badge tone="primary">{part?.title ?? question.letter}</Badge> : null}
      </div>
      <div className={large ? 'text-[17px] leading-relaxed' : undefined}>
        <Markdown>{question.prompt}</Markdown>
      </div>

      {multiple ? (
        <div className={cn('space-y-2', large ? 'mt-5' : 'mt-3')} role="radiogroup" aria-label="Şıklar">
          {question.choices.map((choice, choiceIndex) => {
            const chosen = draft.choiceIndex === choiceIndex;
            return (
              <button
                key={choiceIndex}
                type="button"
                role="radio"
                aria-checked={chosen}
                onClick={() => update({ choiceIndex })}
                className={cn(
                  'flex w-full items-start gap-3 rounded-xl border text-left transition-all',
                  large ? 'px-4 py-3 text-[15px]' : 'px-3 py-2.5 text-sm',
                  chosen ? 'border-primary bg-primary-muted/60 ring-2 ring-primary/20' : 'border-border hover:border-border-strong hover:bg-surface-hover',
                )}
              >
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                    large ? 'size-7' : 'size-6',
                    chosen ? 'bg-primary text-on-primary' : 'bg-surface-muted text-fg-muted',
                  )}
                >
                  {LETTER[choiceIndex]}
                </span>
                <Markdown compact className="min-w-0 flex-1">
                  {choice}
                </Markdown>
              </button>
            );
          })}
        </div>
      ) : (
        <div className={cn('space-y-2', large ? 'mt-5' : 'mt-3')}>
          <textarea
            value={draft.openAnswer}
            onChange={(event) => update({ openAnswer: event.target.value })}
            rows={large ? 6 : 4}
            aria-label="Çözümün"
            placeholder="Çözümünü buraya yaz (ya da kâğıtta çöz), sonra cevabı göster."
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-fg outline-none focus:border-primary"
          />
          {draft.revealed ? (
            <div className="space-y-2 rounded-xl bg-success-muted/50 p-3">
              <p className="text-sm font-medium text-fg">Doğru cevap</p>
              <Markdown compact>{question.answer}</Markdown>
              {question.explanation ? (
                <div className="text-[13px] text-fg-muted">
                  <Markdown compact>{question.explanation}</Markdown>
                </div>
              ) : null}
              <div className="flex gap-2 pt-1">
                <Button size="sm" variant={draft.selfCorrect === true ? 'primary' : 'secondary'} icon={Check} onClick={() => update({ selfCorrect: true })}>
                  Doğru yaptım
                </Button>
                <Button size="sm" variant={draft.selfCorrect === false ? 'danger' : 'secondary'} icon={CircleX} onClick={() => update({ selfCorrect: false })}>
                  Yanlış yaptım
                </Button>
              </div>
            </div>
          ) : (
            <Button size="sm" variant="secondary" icon={Eye} onClick={() => update({ revealed: true })}>
              Cevabı göster
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Every question as a numbered square: where the student is, what is answered, what is still blank, what has a note. */
function QuestionMap({ artifact, attempt, noted }: { artifact: QuizArtifact; attempt: QuizAttempt; noted: ReadonlySet<string> }) {
  return (
    <div>
      <div className="grid grid-cols-6 gap-1.5" aria-label="Sorular">
        {artifact.questions.map((item, position) => {
          const done = isAnswered(item, attempt.drafts[item.id]);
          const current = position === attempt.index;
          const part = item.letter ? artifact.parts.find((row) => row.letter === item.letter) : undefined;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => attempt.go(position)}
              aria-label={`Soru ${position + 1}${done ? ', cevaplandı' : ', boş'}${noted.has(item.id) ? ', notlu' : ''}`}
              aria-current={current ? 'step' : undefined}
              title={part ? `${part.letter}: ${part.title}` : undefined}
              className={cn(
                'relative inline-flex h-9 items-center justify-center rounded-lg text-sm font-semibold tabular-nums transition-colors',
                current
                  ? 'bg-primary text-on-primary shadow-soft'
                  : done
                    ? 'bg-primary-muted text-primary hover:bg-primary-muted/70'
                    : 'bg-surface-muted text-fg-muted hover:bg-surface-hover',
              )}
            >
              {position + 1}
              {item.letter ? <span className="absolute top-0.5 right-1 text-[9px] leading-none font-medium opacity-70">{item.letter}</span> : null}
              {noted.has(item.id) ? <span className="absolute bottom-1 left-1 size-1.5 rounded-full bg-warning" aria-hidden /> : null}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex gap-3 text-[11px] text-fg-subtle">
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rounded-sm bg-primary-muted ring-1 ring-primary/30" aria-hidden />
          Cevaplandı
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rounded-sm bg-surface-muted ring-1 ring-border" aria-hidden />
          Boş
        </span>
        {noted.size > 0 ? (
          <span className="inline-flex items-center gap-1">
            <span className="size-1.5 rounded-full bg-warning" aria-hidden />
            Notlu
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * "Canlı mini sınav": the quiz or mixed set the assistant wrote, solved one
 * question at a time. Finished, it is scored on the server and recorded on
 * its task — correct_count and the review schedule, as the task screen would.
 *
 * `canvas` is the narrow column beside the chat; `wide` is the center peek
 * and the quiz's own page: the question large, a map of every question on
 * the side, ← → and A–F on the keyboard. `side` is what the wide layout's
 * column adds below the map (the PDF), and the canvas puts after the quiz.
 */
export function QuizSolver({
  threadId,
  today,
  messageId,
  artifact,
  layout,
  side = null,
}: {
  threadId: string;
  today: IsoDate;
  messageId: string;
  artifact: QuizArtifact;
  layout: QuizLayout;
  side?: ReactNode;
}) {
  const attempt = useQuizAttempt(artifact);
  const submit = useQuizResult();
  const quizNotes = useQuizNotes(artifact.id);
  const notes = useMemo<QuizNote[]>(() => quizNotes.data ?? [], [quizNotes.data]);
  const noteOf = useMemo(() => new Map(notes.map((note) => [note.questionId, note.body])), [notes]);
  const noted = useMemo(() => new Set(noteOf.keys()), [noteOf]);
  /** Bumped by the N key: the question's note box opens and takes the cursor. */
  const [noteFocus, setNoteFocus] = useState(0);
  const goToQuestion = (questionId: string) => attempt.go(artifact.questions.findIndex((item) => item.id === questionId));
  const rootRef = useRef<HTMLDivElement>(null);
  const wide = layout === 'wide';
  const { question, index, total, answered, practice } = attempt;
  const blanks = total - answered;

  const finish = async () => {
    if (practice) {
      showToast('Pratik turu bitti; ilk sonucun kayıtlı kalır.', 'info');
      attempt.clear();
      return;
    }
    if (blanks > 0) {
      const confirmed = await confirmAction({
        title: `${blanks} soru boş; sınav bitirilsin mi?`,
        message: artifact.taskId ? 'Boş bırakılan sorular yanlış sayılır ve sonuç bağlı göreve işlenir.' : 'Boş bırakılan sorular yanlış sayılır.',
        confirmLabel: 'Bitir',
      });
      if (!confirmed) return;
    }
    submit.mutate(
      { threadId, messageId, answers: attempt.answers(), today },
      {
        onSuccess: (response) => {
          attempt.clear();
          const cards =
            response.cardsPending > 0
              ? ` Yanlış yaptığın ${response.cardsPending} sorunun şıksız ikizi yazılıyor; birazdan Kartlar'da.`
              : response.cardsAdded > 0
                ? ` Yanlış yaptığın ${response.cardsAdded} soru Kartlar'a eklendi.`
                : '';
          showToast(`${response.note ?? 'Sonuç kaydedildi.'}${cards}`, response.note ? 'info' : 'success');
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!keyIsOurs(event, rootRef.current) || !question) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      attempt.go(index - 1);
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      attempt.go(index + 1);
      return;
    }
    if (event.key.toLowerCase() === 'n') {
      event.preventDefault();
      setNoteFocus((count) => count + 1);
      return;
    }
    if (question.choices.length === 0 || question.answerIndex === null) return;
    const key = event.key.toLowerCase();
    const byLetter = LETTER.findIndex((letter) => letter.toLowerCase() === key);
    const choice = byLetter >= 0 ? byLetter : /^[1-6]$/.test(key) ? Number(key) - 1 : -1;
    if (choice >= 0 && choice < question.choices.length) {
      event.preventDefault();
      attempt.update({ choiceIndex: choice });
    }
  });
  useEffect(() => {
    if (!wide || attempt.finished) return;
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [wide, attempt.finished]);

  if (!question) return null;

  if (artifact.result && attempt.finished) {
    const review = (
      <QuizReview
        threadId={threadId}
        messageId={messageId}
        artifact={artifact}
        result={artifact.result}
        onRestart={attempt.startPractice}
        large={wide}
        notes={quizNotes.isSuccess ? notes : null}
      />
    );
    if (!wide) {
      return (
        <div className="space-y-4">
          {review}
          {side}
        </div>
      );
    }
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
        <div className="min-w-0">{review}</div>
        {side ? <aside className="space-y-4 lg:sticky lg:top-0">{side}</aside> : null}
      </div>
    );
  }

  const finishLabel = practice ? 'Pratiği bitir' : blanks > 0 ? `Bitir (${blanks} boş)` : 'Bitir ve kaydet';
  const finishButton = (full: boolean) => (
    <Button icon={Flag} loading={submit.isPending} disabled={answered === 0} fullWidth={full} onClick={() => void finish()}>
      {finishLabel}
    </Button>
  );
  const nav = (
    <div className="flex items-center justify-between gap-2">
      <Button variant="ghost" icon={ArrowLeft} disabled={index === 0} onClick={() => attempt.go(index - 1)}>
        Önceki
      </Button>
      {index < total - 1 ? (
        <Button variant="secondary" onClick={() => attempt.go(index + 1)}>
          Sonraki <ArrowRight className="size-4" aria-hidden />
        </Button>
      ) : (
        finishButton(false)
      )}
    </div>
  );
  const hints = (
    <>
      {practice ? <p className="text-xs text-fg-subtle">Pratik turu: cevapların kaydedilmez, ilk sonucun yerinde kalır.</p> : null}
      {artifact.taskId && !practice ? <p className="text-xs text-fg-subtle">Bitirince sonuç bağlı göreve işlenir; boş bırakılan sorular yanlış sayılır.</p> : null}
    </>
  );
  // Drawn once the quiz's notes are read, so the box starts from the note already written.
  const noteBox = quizNotes.isSuccess ? (
    <QuestionNote key={question.id} messageId={messageId} quizId={artifact.id} questionId={question.id} saved={noteOf.get(question.id) ?? null} focusSignal={noteFocus} />
  ) : null;
  const notesPanel = (compact: boolean) => (
    <QuizNotesPanel threadId={threadId} messageId={messageId} artifact={artifact} notes={notes} onGoTo={goToQuestion} compact={compact} />
  );

  if (!wide) {
    return (
      <div ref={rootRef} className="space-y-4">
        <div className="flex items-center gap-3">
          <ProgressBar value={answered / total} label="Cevaplanan sorular" className="flex-1" />
          <span className="text-xs text-fg-muted tabular-nums">
            {answered}/{total} cevaplandı
          </span>
        </div>
        {artifact.sequence.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1" aria-label="Karışık set sırası">
            {artifact.questions.map((item, position) => (
              <button
                key={item.id}
                type="button"
                onClick={() => attempt.go(position)}
                title={artifact.parts.find((part) => part.letter === item.letter)?.title}
                className={cn(
                  'inline-flex size-7 items-center justify-center rounded-md text-xs font-semibold transition-colors',
                  position === index
                    ? 'bg-primary text-on-primary'
                    : attempt.drafts[item.id]
                      ? 'bg-primary-muted text-primary'
                      : 'bg-surface-muted text-fg-muted hover:bg-surface-hover',
                )}
              >
                {item.letter}
              </button>
            ))}
          </div>
        ) : null}
        <QuestionCard artifact={artifact} attempt={attempt} large={false} />
        {noteBox}
        {nav}
        {hints}
        {notesPanel(true)}
        {side}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
      <div className="min-w-0 space-y-4">
        <QuestionCard artifact={artifact} attempt={attempt} large />
        {noteBox}
        {nav}
        {hints}
      </div>
      <aside className="space-y-4 lg:sticky lg:top-0">
        <div className="space-y-4 rounded-xl border border-border bg-surface p-4 shadow-soft">
          <div>
            <div className="mb-1.5 flex items-baseline justify-between text-xs">
              <span className="font-medium text-fg">İlerleme</span>
              <span className="text-fg-muted tabular-nums">
                {answered}/{total} cevaplandı
              </span>
            </div>
            <ProgressBar value={answered / total} label="Cevaplanan sorular" />
          </div>
          <QuestionMap artifact={artifact} attempt={attempt} noted={noted} />
          {finishButton(true)}
        </div>
        {notesPanel(false)}
        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-fg-subtle">
          <Keyboard className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>
            <kbd className="font-sans font-semibold">←</kbd> <kbd className="font-sans font-semibold">→</kbd> soru değiştir ·{' '}
            <kbd className="font-sans font-semibold">A</kbd>–<kbd className="font-sans font-semibold">F</kbd> şık seç ·{' '}
            <kbd className="font-sans font-semibold">N</kbd> not al
          </span>
        </p>
        {side}
      </aside>
    </div>
  );
}
