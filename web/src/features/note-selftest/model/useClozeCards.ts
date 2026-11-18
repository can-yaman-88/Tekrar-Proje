import { useCards, useCreateCards } from '@entities/card';
import { clozeCardsOf, foldNoteText, type Note } from '@entities/note';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMemo } from 'react';

/** "Boşluklardan kart yap": every block with blanks becomes a cloze card; one already carded is not made twice. */
export function useClozeCardsFromNote(note: Note, body: string) {
  const create = useCreateCards();
  const cards = useCards();
  const pending = useMemo(() => {
    const made = new Set((cards.data ?? []).filter((card) => card.kind === 'cloze').map((card) => foldNoteText(card.front).replace(/\s+/g, ' ').trim()));
    return clozeCardsOf(body).filter((item) => !made.has(foldNoteText(item.text).replace(/\s+/g, ' ').trim()));
  }, [body, cards.data]);
  const run = async () => {
    let made = 0;
    try {
      for (const item of pending) {
        made += await create.mutateAsync({ kind: 'cloze', topicId: note.topicId, text: item.text, extra: `Not: ${note.title}` });
      }
      showToast(`${made} kart Kartlar'a eklendi.`, 'success');
    } catch (error) {
      showToast(describeError(error).message, 'danger');
    }
  };
  return { pending: pending.length, run: () => void run(), busy: create.isPending };
}
