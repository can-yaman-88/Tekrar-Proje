import { dailyLabel, type Note, NOTE_TITLE_MAX } from '@entities/note';
import { formatElapsed, useRunningSession } from '@entities/task-session';
import { NoteEditor, type NoteEditorHandle, SaveStatus } from '@features/note-editor';
import { taskPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Button, Skeleton } from '@shared/ui';
import { AlignVerticalJustifyCenter, Minimize2, Timer } from 'lucide-react';
import { type RefObject, Suspense, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import type { NotePageModel } from '../model/useNotePage';

/** The running stopwatch (task_sessions or the Focus Timer), so a session can be watched from the page. */
export function SessionClock({ className }: { className?: string }) {
  const running = useRunningSession().data ?? null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!running) return null;
  return (
    <Link
      to={taskPath(running.taskId)}
      className={cn('inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary-muted px-2.5 py-1 font-mono text-[12px] text-primary tabular-nums', className)}
      title="Açık sayaç — görevine git"
    >
      <Timer className="size-3.5 animate-pulse" aria-hidden />
      {formatElapsed(running.startedAt, new Date(now))}
    </Link>
  );
}

const wordsOf = (text: string): number => (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;

/**
 * Zen mode: the note alone on the screen — no sidebar, no panels, no
 * toolbar — with typewriter scrolling (the line being written stays in the
 * middle), the session clock and how much is written. Esc leaves.
 */
export function ZenWriter({ vm, note, editor, onExit }: { vm: NotePageModel; note: Note; editor: RefObject<NoteEditorHandle | null>; onExit: () => void }) {
  const [typewriter, setTypewriter] = useState(true);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]') && !document.querySelector('.cm-tooltip-autocomplete')) onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-background" role="dialog" aria-modal aria-label="Odak modu">
      <header className="flex items-center gap-3 border-b border-border/60 px-4 py-2 text-[13px] text-fg-muted">
        <SaveStatus state={vm.autosave.state} problem={vm.autosave.problem} />
        <span className="tabular-nums">{wordsOf(vm.body).toLocaleString('tr-TR')} kelime</span>
        <SessionClock />
        <span className="flex-1" />
        <Button size="sm" variant={typewriter ? 'secondary' : 'ghost'} icon={AlignVerticalJustifyCenter} onClick={() => setTypewriter((value) => !value)} aria-pressed={typewriter}>
          Daktilo
        </Button>
        <Button size="sm" variant="ghost" icon={Minimize2} onClick={onExit}>
          Çık (Esc)
        </Button>
      </header>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-6 pt-12 pb-6">
          {vm.daily ? (
            <h1 className="mb-6 text-3xl font-semibold tracking-tight text-fg">{dailyLabel(note.dailyDate ?? '')}</h1>
          ) : (
            <input
              value={vm.title}
              onChange={(event) => vm.setTitle(event.target.value)}
              maxLength={NOTE_TITLE_MAX}
              aria-label="Notun adı"
              className="mb-6 w-full bg-transparent text-3xl font-semibold tracking-tight text-fg outline-none placeholder:text-fg-subtle"
            />
          )}
          <Suspense fallback={<Skeleton className="h-[60dvh]" />}>
            <NoteEditor
              ref={editor}
              value={vm.body}
              onChange={vm.setBody}
              onSave={vm.saveNow}
              targets={vm.connections.world.targets}
              onFollowLink={vm.followLink}
              parts={vm.parts}
              typewriter={typewriter}
              livePreview={vm.livePreview}
              bare
              autoFocus
              className="zen-editor"
            />
          </Suspense>
        </div>
      </div>
    </div>,
    document.body,
  );
}
