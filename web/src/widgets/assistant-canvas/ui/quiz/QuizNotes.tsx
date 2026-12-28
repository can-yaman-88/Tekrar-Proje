import type { QuizArtifact } from '@contracts/assistant.contract';
import { QUIZ_NOTE_MAX, type QuizNote, quizNotesAsMarkdown, useSaveQuizNote } from '@entities/note';
import { type NoteDraft, SaveNoteDialog, useNoteActions } from '@features/file-library';
import { OutsideAiButton } from '@entities/outside-ai';
import { useModuleOpen } from '@entities/profile';
import { assistantAskPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { Button } from '@shared/ui';
import { MathText } from '@shared/ui/markdown';
import { Check, MessageCircleQuestion, NotebookPen, Sparkles, StickyNote, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

/** Typing pauses this long before the note is saved; leaving the box saves at once. */
const SAVE_AFTER_MS = 700;

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

/**
 * The student's note on the question being solved: where they got stuck,
 * what they found they did not know. Saved as it is typed (and kept after
 * the quiz is scored), so at the end all of them can go to the assistant at
 * once instead of being remembered question by question.
 */
export function QuestionNote({
  messageId,
  quizId,
  questionId,
  saved,
  focusSignal = 0,
  compact = false,
}: {
  messageId: string;
  quizId: string;
  questionId: string;
  /**
   * The note as the server had it when the box opened; null when there was
   * none. The box is drawn once the quiz's notes are read (the caller waits),
   * and keeps its own text from then on.
   */
  saved: string | null;
  /** Bumped (the N key) to open the box and put the cursor in it. */
  focusSignal?: number;
  /** The finished quiz's list: a quieter box. */
  compact?: boolean;
}) {
  const save = useSaveQuizNote();
  const [open, setOpen] = useState(saved !== null);
  const [text, setText] = useState(saved ?? '');
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSent = useRef(saved ?? '');

  const flush = useCallback(
    (value: string) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (value.trim() === lastSent.current.trim()) return;
      lastSent.current = value;
      setState('saving');
      save.mutate(
        { messageId, quizId, questionId, body: value },
        {
          onSuccess: () => {
            setState('saved');
            setError(null);
          },
          onError: (failure) => {
            setState('failed');
            setError(describeError(failure).message);
            lastSent.current = '';
          },
        },
      );
    },
    [messageId, questionId, quizId, save],
  );

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // N pressed: the box opens (if it was shut) and takes the cursor — not when the box first appears.
  const [seenSignal, setSeenSignal] = useState(focusSignal);
  if (focusSignal !== seenSignal) {
    setSeenSignal(focusSignal);
    if (!open) setOpen(true);
  }
  const focusedFor = useRef(focusSignal);
  useEffect(() => {
    if (focusSignal === focusedFor.current) return;
    focusedFor.current = focusSignal;
    textRef.current?.focus();
  }, [focusSignal, open]);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          requestAnimationFrame(() => textRef.current?.focus());
        }}
        className={cn(
          'flex w-full items-center gap-2 rounded-xl border border-dashed border-border-strong px-3 text-left text-xs text-fg-muted transition-colors hover:border-warning hover:bg-warning-muted/30 hover:text-fg',
          compact ? 'py-2' : 'py-3',
        )}
      >
        <NotebookPen className="size-4 shrink-0 text-warning" aria-hidden />
        <span>
          Not al <span className="text-fg-muted">— takıldığın yer, bilmediğini fark ettiğin şey</span>
        </span>
      </button>
    );
  }

  return (
    <div className={cn('rounded-xl border border-warning/40 bg-warning-muted/25', compact ? 'p-2' : 'p-3')}>
      <div className="mb-2 flex items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1 font-medium text-warning">
          <StickyNote className="size-3.5" aria-hidden />
          Notun
        </span>
        <span className={cn('ml-auto', state === 'failed' ? 'text-danger' : 'text-fg-muted')} aria-live="polite">
          {state === 'saving' ? 'Kaydediliyor…' : state === 'saved' ? (
            <span className="inline-flex items-center gap-0.5">
              <Check className="size-3" aria-hidden /> Kaydedildi
            </span>
          ) : state === 'failed' ? `Kaydedilemedi${error ? `: ${error}` : ''}` : ''}
        </span>
        {text.trim() ? (
          <button
            type="button"
            onClick={() => {
              setText('');
              flush('');
              setOpen(false);
            }}
            className="inline-flex items-center gap-0.5 rounded px-1 text-fg-muted hover:text-danger"
            title="Notu sil"
          >
            <Trash2 className="size-3" aria-hidden />
            <span className="sr-only">Notu sil</span>
          </button>
        ) : null}
      </div>
      <textarea
        ref={textRef}
        value={text}
        maxLength={QUIZ_NOTE_MAX}
        onChange={(event) => {
          const value = event.target.value;
          setText(value);
          setState('idle');
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => flush(value), SAVE_AFTER_MS);
        }}
        onBlur={() => flush(text)}
        rows={compact ? 2 : 3}
        aria-label="Bu soruya notun"
        placeholder="Nerede takıldın? Neyi bilmediğini fark ettin? Sınav bitince notlarının hepsini birden asistana sorabilirsin."
        className="w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg outline-none placeholder:text-fg-muted focus:border-warning"
      />
    </div>
  );
}

/** The quiz's notes for the library: one note, every noted question with its key and the student's words. */
function quizNoteDraft(messageId: string, artifact: QuizArtifact, notes: readonly QuizNote[]): NoteDraft {
  const firstNoted = artifact.questions.find((question) => notes.some((note) => note.questionId === question.id));
  return {
    title: `${artifact.title} — notlarım`,
    body: quizNotesAsMarkdown(artifact, notes),
    origin: 'quiz',
    sourceMessageId: messageId,
    place: { courseId: null, topicId: firstNoted?.topicId ?? artifact.questions[0]?.topicId ?? null, taskId: artifact.taskId },
  };
}

/**
 * "Notların": every note of the quiz in one list — a tap goes to its
 * question — and what to do with all of them at once: have the assistant go
 * through them, ask a question with them, or keep them as a note.
 */
export function QuizNotesPanel({
  threadId,
  messageId,
  artifact,
  notes,
  onGoTo,
  compact = false,
}: {
  threadId: string;
  messageId: string;
  artifact: QuizArtifact;
  notes: readonly QuizNote[];
  /** Shows the question a note is on. */
  onGoTo: (questionId: string) => void;
  /** The narrow canvas: the list folds to a count. */
  compact?: boolean;
}) {
  const navigate = useNavigate();
  const noteActions = useNoteActions();
  const notesOpen = useModuleOpen('notes');
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [listOpen, setListOpen] = useState(!compact);
  const order = new Map(artifact.questions.map((question, index) => [question.id, index]));
  const sorted = [...notes].filter((note) => order.has(note.questionId)).sort((a, b) => (order.get(a.questionId) ?? 0) - (order.get(b.questionId) ?? 0));
  if (sorted.length === 0) return null;

  const ask = (send: boolean) =>
    navigate(
      assistantAskPath(
        send
          ? 'Z1 sınavını çözerken aldığım notları tek tek yorumla: her notta neyi bilmediğimi, takıldığım yerin arkasındaki kavramı ve ne çalışmam gerektiğini açıkla.'
          : 'Z1 sınavındaki notlarıma göre: ',
        { kind: 'quiz', id: messageId },
        { threadId, send },
      ),
    );

  return (
    <div className="space-y-3 rounded-xl border border-warning/40 bg-surface p-4 shadow-soft">
      <div className="flex items-center gap-2">
        <StickyNote className="size-4 text-warning" aria-hidden />
        <h3 className="text-sm font-semibold text-fg">Notların · {sorted.length}</h3>
        {compact ? (
          <button type="button" onClick={() => setListOpen((value) => !value)} className="ml-auto text-xs font-medium text-fg-muted hover:text-fg">
            {listOpen ? 'Gizle' : 'Göster'}
          </button>
        ) : null}
      </div>
      {listOpen ? (
        <ul className="max-h-64 space-y-1 overflow-y-auto">
          {sorted.map((note) => (
            <li key={note.questionId}>
              <button
                type="button"
                onClick={() => onGoTo(note.questionId)}
                className="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-surface-hover"
              >
                <span className="shrink-0 font-semibold text-warning tabular-nums">S{(order.get(note.questionId) ?? 0) + 1}</span>
                <span className="line-clamp-2 min-w-0 text-fg">
                  <MathText>{note.body}</MathText>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="grid gap-2">
        <Button size="sm" icon={Sparkles} onClick={() => ask(true)} title="Notların, soruları ve cevap anahtarıyla birlikte asistana gider">
          Notlarımı yorumlat
        </Button>
        <Button size="sm" variant="secondary" icon={MessageCircleQuestion} onClick={() => ask(false)}>
          Notlarımla soru sor
        </Button>
        <OutsideAiButton
          text="Z1 sınavını çözerken aldığım notları tek tek yorumla: her notta neyi bilmediğimi, takıldığım yerin arkasındaki kavramı ve ne çalışmam gerektiğini açıkla."
          refs={{ kind: 'quiz', id: messageId }}
          size="sm"
          variant="ghost"
        />
        {notesOpen ? (
          <Button size="sm" variant="ghost" icon={StickyNote} onClick={() => setDraft(quizNoteDraft(messageId, artifact, sorted))}>
            Notlara kaydet
          </Button>
        ) : null}
      </div>
      <SaveNoteDialog draft={draft} actions={noteActions} onClose={() => setDraft(null)} />
    </div>
  );
}
