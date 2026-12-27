import type { IsoDate } from '@contracts/enums.contract';
import {
  PlanInterpretationSchema,
  PlanRunSummarySchema,
  WeeklyPlanApplyResponseSchema,
  WeeklyPlanResponseSchema,
  type PlanInterpretation,
  type PlanRunSummary,
  type WeeklyPlanApplyResponse,
  type WeeklyPlanMode,
  type WeeklyPlanResponse,
} from '@contracts/weekly-plan.contract';
import { BaseRepository } from '@shared/api/repository';
import { invokeEdgeFunction } from '@shared/api/supabase';
import { AppError } from '@shared/lib/errors';
import { z } from 'zod';

/** One weekly plan that was written, and whether it was taken back. */
export interface PlanRun {
  id: string;
  weekStart: IsoDate;
  weekEnd: IsoDate;
  /** Set when only this one day was planned again. */
  day: IsoDate | null;
  /** 'auto' is the Monday job. */
  source: 'manual' | 'auto';
  /** add: the plan only added; nothing was replaced. */
  mode: 'replace' | 'add';
  status: 'applied' | 'reverted';
  requestText: string | null;
  interpretation: PlanInterpretation;
  summary: PlanRunSummary;
  appliedAt: string | null;
  revertedAt: string | null;
}

const RevertResultSchema = z.object({
  runs: z.number().int(),
  removed: z.number().int(),
  kept: z.number().int(),
  restored: z.number().int(),
});
export type PlanRevertResult = z.infer<typeof RevertResultSchema>;

const EMPTY_INTERPRETATION: PlanInterpretation = { lines: [], standing: [], warnings: [] };

const RUN_SELECT =
  'id, week_start, week_end, day, source, mode, status, request_text, interpretation, summary, applied_at, reverted_at';

class PlanRunsRepository extends BaseRepository {
  /** "Haftayı planla": the week laid out by the planner's own rules, without any AI. Nothing on the board changes. */
  async preview(ask: { today: IsoDate; weekStart: IsoDate; mode: WeeklyPlanMode }): Promise<WeeklyPlanResponse> {
    return invokeEdgeFunction('generate-weekly-plan', { action: 'preview', phrase: false, ...ask }, WeeklyPlanResponseSchema);
  }

  /** Writes a previewed plan; refused when the week changed after the preview. */
  async apply(runId: string): Promise<WeeklyPlanApplyResponse> {
    return invokeEdgeFunction('generate-weekly-plan', { action: 'apply', runId }, WeeklyPlanApplyResponseSchema);
  }

  /** Plans that were written, newest first. Previews never applied are not history. */
  async listRecent(limit = 20): Promise<PlanRun[]> {
    const rows = await this.execute(
      'weekly_plan_runs.list',
      this.db
        .from('weekly_plan_runs')
        .select(RUN_SELECT)
        .neq('status', 'preview')
        .order('created_at', { ascending: false })
        .limit(limit),
    );
    return rows.map((row) => ({
      id: row.id,
      weekStart: row.week_start,
      weekEnd: row.week_end,
      day: row.day,
      source: row.source === 'auto' ? 'auto' : 'manual',
      mode: row.mode === 'add' ? 'add' : 'replace',
      status: row.status === 'reverted' ? 'reverted' : 'applied',
      requestText: row.request_text,
      // Stored JSON from any version of the planner: read what is readable.
      interpretation: PlanInterpretationSchema.safeParse(row.interpretation).data ?? EMPTY_INTERPRETATION,
      summary: PlanRunSummarySchema.safeParse(row.summary).data ?? PlanRunSummarySchema.parse({}),
      appliedAt: row.applied_at,
      revertedAt: row.reverted_at,
    }));
  }

  /**
   * Puts the days this plan covered back as they were before it. A later plan
   * of the same days is undone with it, first — it was built on this one.
   */
  async revert(runId: string): Promise<PlanRevertResult> {
    const { data, error } = await this.db.rpc('revert_weekly_plan_run', { p_run_id: runId });
    if (error) {
      throw /already_reverted/i.test(error.message)
        ? new AppError('conflict', 'Bu plan zaten geri alınmış.', { cause: error })
        : new AppError('server', 'Plan geri alınamadı.', { cause: error });
    }
    const parsed = RevertResultSchema.safeParse(data);
    if (!parsed.success) throw new AppError('server', 'Sunucudan beklenmeyen yanıt geldi.', { cause: parsed.error });
    return parsed.data;
  }
}

export const planRunsRepository = new PlanRunsRepository();
