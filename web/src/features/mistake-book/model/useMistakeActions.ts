import { MAX_MISTAKE_CARDS_PER_CALL } from '@contracts/cards.contract';
import { cardKeys, useCards, useWriteMistakeCards } from '@entities/card';
import {
  normalizeMistake,
  useAddMistake,
  useDeleteMistake,
  useRemoveMistakes,
  useReopenMistake,
  useResolveMistake,
  useSetMistakeCorrection,
  useUpdateMistake,
} from '@entities/topic-mistake';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

const fail = (error: unknown) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

/** Said once per write, so the student knows an offline change is not lost. */
const queuedNote = () => (onlineManager.isOnline() ? '' : ' Bağlantı gelince kaydedilecek.');

const TOO_SHORT = 'Takıldığın yeri en az iki harfle yaz.';

/**
 * Everything the student can do to a book entry, with the feedback each one
 * deserves: a resolve can be taken back from the toast, a delete is asked for
 * first (by the screen), and nothing fails silently.
 */
export function useMistakeActions() {
  const resolveMutation = useResolveMistake();
  const reopenMutation = useReopenMistake();
  const deleteMutation = useDeleteMistake();
  const updateMutation = useUpdateMistake();
  const addMutation = useAddMistake();
  const correctionMutation = useSetMistakeCorrection();
  const removeManyMutation = useRemoveMistakes();
  const writeCards = useWriteMistakeCards();
  const cards = useCards();
  const queryClient = useQueryClient();

  /** Entries that have their card already. */
  const carded = useMemo(() => new Set((cards.data ?? []).flatMap((card) => (card.mistakeId ? [card.mistakeId] : []))), [cards.data]);
  const hasCard = useCallback((mistakeId: string) => carded.has(mistakeId), [carded]);

  const { mutateAsync: writeCardsAsync } = writeCards;
  /**
   * "Karta çevir": the entries written as engineering cards (a trap, or a
   * formula's boundary) — a dozen a call; vague ones are said so, not carded.
   */
  const toCards = useCallback(
    async (mistakeIds: readonly string[]) => {
      if (mistakeIds.length === 0) return;
      showToast(mistakeIds.length > 1 ? `${mistakeIds.length} madde karta çevriliyor…` : 'Karta çevriliyor…', 'info');
      let made = 0;
      let vague = 0;
      let note: string | null = null;
      try {
        for (let from = 0; from < mistakeIds.length; from += MAX_MISTAKE_CARDS_PER_CALL) {
          const result = await writeCardsAsync(mistakeIds.slice(from, from + MAX_MISTAKE_CARDS_PER_CALL));
          made += result.made;
          vague += result.vague;
          note = result.note ?? note;
        }
      } catch (error) {
        showToast(describeError(error).message, 'danger');
        return;
      }
      const parts = [
        made > 0 ? `${made} kart yazıldı` : 'Kart yazılmadı',
        vague > 0 ? `${vague} madde neyin yanlış gittiğini söylemediği için kart olmadı` : null,
      ].filter(Boolean);
      showToast(`${parts.join('; ')}.${made === 0 && note ? ` ${note}` : ''}`, made > 0 ? 'success' : 'info');
    },
    [writeCardsAsync],
  );

  const { mutate: reopenMutate } = reopenMutation;
  const reopen = useCallback(
    (mistakeId: string, quiet = false) => {
      reopenMutate(mistakeId, { onError: fail });
      if (!quiet) showToast(`Madde yeniden açıldı; konunun görevlerinde yine karşına çıkacak.${queuedNote()}`, 'info');
    },
    [reopenMutate],
  );

  const { mutate: resolveMutate } = resolveMutation;
  const resolve = useCallback(
    (mistakeId: string) => {
      resolveMutate({ mistakeId, at: new Date().toISOString() }, { onError: fail });
      showToast(`Çözüldü olarak işaretlendi.${queuedNote()}`, 'success', {
        label: 'Geri al',
        onClick: () => reopen(mistakeId, true),
      });
    },
    [reopen, resolveMutate],
  );

  const { mutate: deleteMutate } = deleteMutation;
  const remove = useCallback(
    (mistakeId: string) => {
      deleteMutate(mistakeId, { onError: fail });
      showToast(`Madde silindi.${queuedNote()}`, 'info');
    },
    [deleteMutate],
  );

  const { mutate: updateMutate } = updateMutation;
  /** True when the change was taken, so an inline editor knows to close. */
  const update = useCallback(
    (mistakeId: string, body: string, concept: string | null): boolean => {
      if (!normalizeMistake(body, concept)) {
        showToast(TOO_SHORT, 'danger');
        return false;
      }
      updateMutate({ mistakeId, body, concept }, { onError: fail });
      const note = queuedNote();
      if (note) showToast(`Düzeltildi.${note}`, 'info');
      return true;
    },
    [updateMutate],
  );

  const { mutate: addMutate } = addMutation;
  const add = useCallback(
    (topicId: string, body: string, concept: string | null): boolean => {
      if (!normalizeMistake(body, concept)) {
        showToast(TOO_SHORT, 'danger');
        return false;
      }
      addMutate({ id: crypto.randomUUID(), topicId, body, concept }, { onError: fail });
      showToast(`Deftere eklendi; bu konunun görevini açtığında karşına çıkacak.${queuedNote()}`, 'success');
      return true;
    },
    [addMutate],
  );

  const { mutate: correctionMutate } = correctionMutation;
  /** "Doğrusu" next to the entry; empty takes it away. Its card (Otomatik kart) follows on the server. */
  const setCorrection = useCallback(
    (mistakeId: string, text: string) => {
      correctionMutate(
        { mistakeId, text },
        { onError: fail, onSuccess: () => void queryClient.invalidateQueries({ queryKey: cardKeys.all }) },
      );
      const note = queuedNote();
      if (note) showToast(`Kaydedildi.${note}`, 'info');
    },
    [correctionMutate, queryClient],
  );

  const { mutate: removeManyMutate } = removeManyMutation;
  /** Several entries at once, asked for first by the screen. */
  const removeMany = useCallback(
    (mistakeIds: readonly string[]) => {
      if (mistakeIds.length === 0) return;
      removeManyMutate(mistakeIds, { onError: fail, onSuccess: () => void queryClient.invalidateQueries({ queryKey: cardKeys.all }) });
      showToast(`${mistakeIds.length} madde silindi.${queuedNote()}`, 'info');
    },
    [queryClient, removeManyMutate],
  );

  const inFlight = <T,>(mutation: { isPending: boolean; isPaused: boolean; variables: T | undefined }) =>
    mutation.isPending && !mutation.isPaused ? mutation.variables : undefined;

  const busyId =
    inFlight(resolveMutation)?.mistakeId ??
    inFlight(reopenMutation) ??
    inFlight(deleteMutation) ??
    inFlight(updateMutation)?.mistakeId ??
    inFlight(correctionMutation)?.mistakeId ??
    null;

  return {
    resolve,
    reopen: (mistakeId: string) => reopen(mistakeId),
    remove,
    update,
    add,
    setCorrection,
    removeMany,
    removingMany: removeManyMutation.isPending,
    toCards: (mistakeIds: readonly string[]) => void toCards(mistakeIds),
    writingCards: writeCards.isPending,
    hasCard,
    busyId,
  };
}

export type MistakeActions = ReturnType<typeof useMistakeActions>;

