import { useMentionables } from '@entities/assistant';
import {
  backlinksOf,
  mentionsOf,
  type Note,
  useCreateNote,
  useNoteLinks,
  useNotes,
} from '@entities/note';
import { notePath } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { outgoingOf } from './connections';
import { buildLinkWorld } from './world';

/** What [[links]] can mean for this student now: their notes by title and their rows by id. */
export function useLinkWorld() {
  const today = useToday();
  const notes = useNotes();
  const mentionables = useMentionables(today);
  return useMemo(() => buildLinkWorld(notes.data ?? [], mentionables.data), [notes.data, mentionables.data]);
}

/**
 * A note's ties: the notes linking to it (with the lines), the notes that
 * write its title without a link, and what its text — as it is being
 * written — links to.
 */
export function useNoteConnections(note: Note | null, body: string) {
  const notes = useNotes();
  const links = useNoteLinks();
  const world = useLinkWorld();
  const all = useMemo(() => notes.data ?? [], [notes.data]);
  const backlinks = useMemo(() => (note ? backlinksOf(note, links.data ?? [], new Map(all.map((one) => [one.id, one]))) : []), [all, links.data, note]);
  const mentions = useMemo(() => (note ? mentionsOf(note, all, new Set(backlinks.map((backlink) => backlink.note.id))) : []), [all, backlinks, note]);
  const outgoing = useMemo(() => outgoingOf(body, world), [body, world]);
  return { world, backlinks, mentions, outgoing, loading: links.isPending };
}

/**
 * A note written from a link to it that had none yet: the title the link
 * wrote, where the linking note sits (a daily note's links go to Genel), and
 * opened for writing.
 */
export function useCreateLinkedNote() {
  const create = useCreateNote();
  const navigate = useNavigate();
  return useCallback(
    async (title: string, from: Pick<Note, 'kind' | 'courseId' | 'topicId'> | null) => {
      const id = crypto.randomUUID();
      const place = from && from.kind !== 'daily' ? { courseId: from.courseId, topicId: from.topicId } : { courseId: null, topicId: null };
      try {
        await create.mutateAsync({ id, title, body: '', origin: 'own', place, sourceMessageId: null });
        navigate(notePath(id, { edit: true }));
      } catch (error) {
        showToast(describeError(error).message, 'danger');
      }
    },
    [create, navigate],
  );
}
