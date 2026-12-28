import { type DailyCheckinAnswer, DailyCheckinAnswerSchema } from '@contracts/daily-checkin.contract';
import { invokeEdgeFunction } from '@shared/api/supabase';

/**
 * Asks the server to read the report (and its files) and update the plan. A
 * report with files comes back as a list to approve; nothing is applied yet.
 */
export function processCheckin(dailyLogId: string): Promise<DailyCheckinAnswer> {
  return invokeEdgeFunction('daily-checkin', { dailyLogId, review: true }, DailyCheckinAnswerSchema);
}

/** The student's yes to that list, named by its version: applied, or a new list when the plan moved on meanwhile. */
export function approveCheckin(dailyLogId: string, version: string): Promise<DailyCheckinAnswer> {
  return invokeEdgeFunction('daily-checkin', { dailyLogId, review: true, approve: version }, DailyCheckinAnswerSchema);
}
