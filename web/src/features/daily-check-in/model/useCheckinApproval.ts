import type { CheckinPreview, DailyCheckinAnswer } from '@contracts/daily-checkin.contract';
import { checkinHistoryRepository } from '@entities/daily-log';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { approveCheckin } from '../data/checkin.api';
import { useCheckinDraftStore } from './checkin-draft.store';
import { recoverOutcome } from './recoverOutcome';

/**
 * The student's answer to a report read from files: yes applies the list they
 * see (or brings a new one, when the plan changed meanwhile), no deletes the
 * report as if it had never been sent.
 */
export function useCheckinApproval() {
  const queryClient = useQueryClient();
  /** The list that replaced the one just approved; it stays on screen while its own yes is on the way. */
  const [renewed, setRenewed] = useState<CheckinPreview | null>(null);

  const approve = useMutation<DailyCheckinAnswer, Error, { dailyLogId: string; version: string }>({
    networkMode: 'always',
    retry: false,
    mutationFn: async ({ dailyLogId, version }) => {
      try {
        return await approveCheckin(dailyLogId, version);
      } catch (error) {
        // The yes may have arrived although the browser believes it did not.
        const recovered = await recoverOutcome(dailyLogId);
        if (recovered && !('awaitingApproval' in recovered)) return recovered;
        throw error;
      }
    },
    onSuccess: async (answer) => {
      if ('awaitingApproval' in answer) {
        setRenewed(answer);
        return;
      }
      useCheckinDraftStore.getState().reset();
      await queryClient.invalidateQueries();
    },
  });

  const discard = useMutation({
    retry: false,
    // Nothing was applied: there is nothing to put back, only the report and its files to delete.
    mutationFn: ({ dailyLogId }: { dailyLogId: string }) => checkinHistoryRepository.delete(dailyLogId, false),
    onSuccess: () => useCheckinDraftStore.getState().setPending(null),
  });

  return {
    approve,
    discard,
    /** The report applied, or the list that stands now; null before the student has answered. */
    answer: approve.data && !('awaitingApproval' in approve.data) ? approve.data : renewed,
    reset: () => {
      approve.reset();
      discard.reset();
      setRenewed(null);
    },
  };
}
