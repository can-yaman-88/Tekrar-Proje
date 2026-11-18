import { type Note, useSaveNoteText } from '@entities/note';
import { CanvasBoard } from '@features/note-canvas';
import { NoteReader, useLinkWorld } from '@features/note-links';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BesidePicker } from './BesidePane';

/**
 * A whiteboard note: the board itself, saved a moment after each change (and
 * when the page closes); its cards read as notes do — links, formulas, embeds.
 */
export function CanvasNoteView({ note }: { note: Note }) {
  const world = useLinkWorld();
  const save = useSaveNoteText();
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [picker, setPicker] = useState<((title: string | null) => void) | null>(null);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const body = pending.current;
    pending.current = null;
    if (body === null) return;
    save.mutate({ id: note.id, body }, { onError: (error) => showToast(describeError(error).message, 'danger') });
    // The mutation's identity changes every render; the note's id is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);
  useEffect(() => () => flush(), [flush]);
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [flush]);

  return (
    <>
      <CanvasBoard
        body={note.body}
        className="h-[75dvh]"
        onChange={(body) => {
          pending.current = body;
          clearTimeout(timer.current);
          timer.current = setTimeout(flush, 900);
        }}
        renderCard={(text) => <NoteReader body={text} world={world} source={note} compact />}
        pickNote={() => new Promise((resolve) => setPicker(() => resolve))}
      />
      {picker ? (
        <BesidePicker
          current={note}
          onClose={() => {
            picker(null);
            setPicker(null);
          }}
          onPick={(id) => {
            picker(world.targets.find((target) => target.kind === 'note' && target.id === id)?.insert ?? null);
            setPicker(null);
          }}
        />
      ) : null}
    </>
  );
}
