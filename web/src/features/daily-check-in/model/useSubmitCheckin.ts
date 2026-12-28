import type { DailyCheckinAnswer } from '@contracts/daily-checkin.contract';
import { extensionFor } from '@entities/attachment';
import { checkinFileRepository, dailyLogRepository } from '@entities/daily-log';
import { isAppError } from '@shared/lib/errors';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { processCheckin } from '../data/checkin.api';
import { reportDateFor } from '../domain/report-date';
import { useCheckinDraftStore, type PendingLog } from './checkin-draft.store';
import { recoverOutcome } from './recoverOutcome';
import type { PickedCheckinFile } from './useCheckinFiles';

export interface CheckinSubmission {
  report: string;
  files: readonly PickedCheckinFile[];
}

/**
 * Retry-safe submission:
 *  1. insert a `pending` daily_log (reused if an earlier attempt made it),
 *  2. upload the files not uploaded yet, one after another (F1, F2…),
 *  3. ask the Edge Function to process the log. With files it answers with a
 *     list to approve (useCheckinApproval) and the draft is kept until then.
 * A failure at any step leaves the log in place, so trying again continues
 * where it stopped instead of writing the day twice.
 */
export function useSubmitCheckin() {
  const queryClient = useQueryClient();

  return useMutation<DailyCheckinAnswer, Error, CheckinSubmission>({
    mutationKey: ['daily-checkin', 'submit'],
    // The page shows its own progress and result: run and report, never wait in a queue.
    networkMode: 'always',
    // The model's answer is not something to send twice behind the student's back.
    retry: false,
    mutationFn: async ({ report, files }) => {
      const store = useCheckinDraftStore.getState();
      // After midnight the report is still about the evening before.
      const date = reportDateFor();
      const reusable = store.pending !== null && store.pending.date === date && store.pending.text === report;

      let pending: PendingLog | null = reusable ? store.pending : null;
      if (!pending) {
        const id = await dailyLogRepository.create({ logDate: date, rawText: report });
        pending = { id, date, text: report, uploadedKeys: [] };
        useCheckinDraftStore.getState().setPending(pending);
      }

      for (const entry of files) {
        if (pending.uploadedKeys.includes(entry.key)) continue;
        await checkinFileRepository.add(pending.id, {
          objectName: `${crypto.randomUUID()}.${extensionFor(entry.mimeType)}`,
          filename: entry.file.name,
          mimeType: entry.mimeType,
          file: entry.file,
        });
        pending = { ...pending, uploadedKeys: [...pending.uploadedKeys, entry.key] };
        useCheckinDraftStore.getState().setPending(pending);
      }

      try {
        return await processCheckin(pending.id);
      } catch (error) {
        // The request may have reached the server although the browser
        // believes it failed. Before reporting anything, look at what the
        // check-in actually did.
        const recovered = await recoverOutcome(pending.id);
        if (recovered) return recovered;
        throw error;
      }
    },
    onSuccess: async (answer) => {
      if ('awaitingApproval' in answer) return;
      useCheckinDraftStore.getState().reset();
      // A check-in touches nearly everything: tasks, reviews, the mistake
      // book, exams, notes, timed work, files and its own history.
      await queryClient.invalidateQueries();
    },
    onError: (error) => {
      // Already processed elsewhere (a retry that raced): nothing left to resend.
      if (isAppError(error) && error.kind === 'conflict') useCheckinDraftStore.getState().setPending(null);
    },
  });
}
