import { DailyCheckinResponseSchema, type DailyCheckinResponse } from '@contracts/daily-checkin.contract';
import { invokeEdgeFunction } from '@shared/api/supabase';

/** Asks the server to read the report (and its files) and update the plan. */
export function processCheckin(dailyLogId: string): Promise<DailyCheckinResponse> {
  return invokeEdgeFunction('daily-checkin', { dailyLogId }, DailyCheckinResponseSchema);
}
