import type { DebriefBookOutcome, RecordDebriefResult } from '@contracts/session-coach.contract';
import { MAX_OPEN_MISTAKES_PER_TOPIC } from '@domain/session-coach';
import { type RecordDebriefInput, sessionCoachKeys, sessionCoachRepository, type SessionDebrief } from '@entities/session-coach';
import { useSessionStore } from '@entities/session';
import { normalizeMistake, TOPIC_MISTAKE_SCOPE, topicMistakeKeys, type TopicMistake } from '@entities/topic-mistake';
import { describeError, toAppError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';
import { keepAfterFailure, useDebriefOutbox } from './debrief-outbox.store';

export interface RecordDebriefVariables {
  input: RecordDebriefInput;
  /** For the note shown at once, before the server has it. */
  display: { taskTitle: string; topicId: string; topicTitle: string; courseLabel: string };
}

interface Snapshot {
  day: SessionDebrief[] | undefined;
  topic: TopicMistake[] | undefined;
}

/**
 * Where the sentence would land, judged the way record_session_debrief
 * judges it, from the topic's open entries already on screen: the same open
 * sentence is not news, and a topic keeps at most three. Null when the
 * entries are not loaded — the server decides, and the list follows.
 */
export function predictBook(input: Pick<RecordDebriefInput, 'toBook' | 'body'>, openEntries: readonly Pick<TopicMistake, 'body' | 'resolvedAt'>[] | undefined): DebriefBookOutcome | null {
  const body = input.body === null ? null : normalizeMistake(input.body)?.body ?? null;
  if (!input.toBook || body === null) return 'note_only';
  if (openEntries === undefined) return null;
  const open = openEntries.filter((entry) => entry.resolvedAt === null);
  if (open.some((entry) => entry.body.toLocaleLowerCase('tr') === body.toLocaleLowerCase('tr'))) return 'duplicate';
  return open.length >= MAX_OPEN_MISTAKES_PER_TOPIC ? 'topic_full' : 'added';
}

const SAVED: Record<DebriefBookOutcome, string> = {
  added: 'Hata defterine yazıldı; bu konuya döndüğünde karşına çıkacak.',
  duplicate: 'Bu cümle defterde zaten vardı; not akşamki değerlendirmene eklendi.',
  topic_full: 'Konuda 3 açık madde var; cümlen not olarak kaydedildi. Birini “Çözdüm” deyip kapatırsan yer açılır.',
  note_only: 'Not kaydedildi; akşamki değerlendirmede karşına çıkacak.',
};

/**
 * Saves a Yarış Mühendisi note. It goes through the mistake book's own queue
 * (one scope), so a note written offline, then an entry resolved, reach the
 * server in that order. The note and — when it is one — the new entry show at
 * once under ids chosen here; a model's label follows once the note has
 * landed, and the sentence is never changed.
 */
export function useRecordDebrief() {
  const queryClient = useQueryClient();
  return useMutation<RecordDebriefResult, Error, RecordDebriefVariables, Snapshot>({
    mutationKey: [...sessionCoachKeys.all, 'record'],
    scope: TOPIC_MISTAKE_SCOPE,
    mutationFn: async ({ input }) => {
      const result = await sessionCoachRepository.record(input);
      if (input.body !== null) {
        // Best effort: without a model the note simply has no label.
        void sessionCoachRepository.label(result.debrief_id).then(
          () =>
            Promise.all([
              queryClient.invalidateQueries({ queryKey: topicMistakeKeys.all }),
              queryClient.invalidateQueries({ queryKey: [...sessionCoachKeys.all, 'day'] }),
            ]),
          () => undefined,
        );
      }
      return result;
    },
    onMutate: async ({ input, display }) => {
      // Kept until the server confirms it: a closed tab does not lose it.
      const userId = useSessionStore.getState().session?.user.id ?? null;
      if (userId) useDebriefOutbox.getState().add({ input, display, userId, queuedAt: new Date().toISOString() });
      const dayKey = sessionCoachKeys.day(input.on);
      const topicKey = topicMistakeKeys.forTopic(display.topicId);
      await Promise.all([queryClient.cancelQueries({ queryKey: dayKey }), queryClient.cancelQueries({ queryKey: topicKey })]);
      const snapshot: Snapshot = {
        day: queryClient.getQueryData<SessionDebrief[]>(dayKey),
        topic: queryClient.getQueryData<TopicMistake[]>(topicKey),
      };
      const book = predictBook(input, snapshot.topic);
      const now = new Date().toISOString();
      const body = input.body === null ? null : (normalizeMistake(input.body)?.body ?? null);
      const note: SessionDebrief = {
        id: input.id,
        taskId: input.taskId,
        taskTitle: display.taskTitle,
        topicId: display.topicId,
        topicTitle: display.topicTitle,
        courseLabel: display.courseLabel,
        mistakeId: book === 'added' ? input.mistakeId : null,
        localDate: input.on,
        reason: input.reason,
        estimate: input.estimate,
        actual: input.actual,
        cause: input.cause,
        body,
        label: null,
        book: book ?? 'note_only',
        createdAt: now,
        isPending: true,
      };
      queryClient.setQueryData<SessionDebrief[]>(dayKey, (list) => [...(list ?? []).filter((item) => item.id !== note.id), note]);
      if (book === 'added' && input.mistakeId !== null && body !== null) {
        const entry: TopicMistake = {
          id: input.mistakeId,
          topicId: display.topicId,
          body,
          concept: null,
          correction: null,
          taskId: input.taskId,
          fromCheckin: false,
          createdAt: now,
          resolvedAt: null,
          fileCount: 0,
        };
        queryClient.setQueryData<TopicMistake[]>(topicKey, (list) => (list ? [entry, ...list] : list));
      }
      if (!onlineManager.isOnline()) {
        showToast('Bağlantı yok: not bu tarayıcıda bekliyor, bağlantı gelince kaydedilecek.', 'info');
      }
      return snapshot;
    },
    onSuccess: (result, { input }) => {
      useDebriefOutbox.getState().remove(input.id);
      showToast(SAVED[result.book], 'success');
    },
    onError: (error, { input, display }, snapshot) => {
      if (snapshot) {
        queryClient.setQueryData(sessionCoachKeys.day(input.on), snapshot.day);
        queryClient.setQueryData(topicMistakeKeys.forTopic(display.topicId), snapshot.topic);
      }
      const keep = keepAfterFailure(toAppError(error).kind);
      if (!keep) useDebriefOutbox.getState().remove(input.id);
      showToast(
        keep
          ? `Not şimdi kaydedilemedi; bu tarayıcıda bekliyor, uygulama yeniden açılınca tekrar denenecek. ${describeError(error).message}`
          : `Not kaydedilemedi. ${describeError(error).message}`,
        'danger',
      );
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: topicMistakeKeys.all }),
        queryClient.invalidateQueries({ queryKey: [...sessionCoachKeys.all, 'day'] }),
      ]),
  });
}
