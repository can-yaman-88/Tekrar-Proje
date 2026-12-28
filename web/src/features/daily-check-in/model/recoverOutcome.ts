import type { DailyCheckinAnswer } from '@contracts/daily-checkin.contract';
import { dailyLogRepository } from '@entities/daily-log';
import { decideRecovery } from '../domain/recovery';

/**
 * How long a check-in the server is still working on is given to finish. The
 * server gives the model 75 s; a connection that dropped early in that wait
 * should still end in the answer, not in an error.
 */
const RECOVERY_WINDOW_MS = 90_000;
const RECOVERY_DELAY_MS = 3_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Turns "we do not know what happened" into an answer: the result when the
 * check-in went through despite the error (or a closed tab), its list when it
 * waits for approval, null when there is genuinely nothing on the server.
 */
export async function recoverOutcome(dailyLogId: string): Promise<DailyCheckinAnswer | null> {
  const giveUpAt = Date.now() + RECOVERY_WINDOW_MS;
  for (;;) {
    const outcome = await dailyLogRepository.fetchOutcome(dailyLogId).catch(() => null);
    if (outcome === null) return null;
    const step = decideRecovery(outcome);
    if (step.action === 'use-result') return outcome.state === 'succeeded' ? outcome.result : outcome.state === 'awaiting-approval' ? outcome.preview : null;
    if (step.action === 'report-error' || Date.now() + RECOVERY_DELAY_MS > giveUpAt) return null;
    await wait(RECOVERY_DELAY_MS);
  }
}
