import type { IsoDate } from '@contracts/enums.contract';
import {
  WeeklyPlanApplyResponseSchema,
  WeeklyPlanResponseSchema,
  type WeeklyPlanApplyResponse,
  type WeeklyPlanMode,
  type WeeklyPlanRequest,
  type WeeklyPlanResponse,
} from '@contracts/weekly-plan.contract';
import { invokeEdgeFunction } from '@shared/api/supabase';

export interface PlanPreviewInput {
  weekStart: IsoDate;
  /** The phone's own date: the plan starts there, never on a day already behind. */
  today: IsoDate;
  /** What the student wants of the week, in their own words. */
  request: string | null;
  /** Plan only this day again; null for the whole week. */
  day: IsoDate | null;
  /** add: plan on top of the week, removing nothing. */
  mode: WeeklyPlanMode;
}

/** Plans the week and shows it. Nothing on the board changes until it is applied. */
export function previewWeeklyPlan({ weekStart, today, request, day, mode }: PlanPreviewInput): Promise<WeeklyPlanResponse> {
  const body: WeeklyPlanRequest = {
    action: 'preview',
    weekStart,
    today,
    mode,
    ...(request ? { request } : {}),
    ...(day ? { day } : {}),
  };
  return invokeEdgeFunction('generate-weekly-plan', body, WeeklyPlanResponseSchema);
}

/** Writes a preview. Refused (conflict) when the week changed since it was made. */
export function applyWeeklyPlan(runId: string): Promise<WeeklyPlanApplyResponse> {
  const body: WeeklyPlanRequest = { action: 'apply', runId };
  return invokeEdgeFunction('generate-weekly-plan', body, WeeklyPlanApplyResponseSchema);
}
