// POST /functions/v1/generate-weekly-plan
//   { action: 'preview', weekStart?, today?, request?, day?, mode?, phrase? }  → a plan, nothing written
//   { action: 'apply', runId }                                → the preview, written
//   { action: 'generate', weekStart?, today?, userId? }        → both (the Monday job)
//
// 1. Authenticate (a student's JWT, or the service key for the cron job).
// 2. Plan the week as a preview (preview.ts): the student's words read into
//    planner settings, every topic scored and laid out in deterministic code,
//    the slots phrased, the plan recorded as a run.
// 3. A run is a preview until applied, and once applied, everything it
//    replaced is kept so it can be undone.
import {
  WeeklyPlanRequestSchema,
  type WeeklyPlanApplyResponse,
  type WeeklyPlanResponse,
} from '../_shared/contracts/weekly-plan.contract.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, readJson, sameSecret } from '../_shared/http.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { previewWeek } from './preview.ts';
import { WeeklyPlanRepository } from './repository.ts';

/**
 * The whole request's budget for the model. Reading the request and phrasing
 * the plan are two answers in a row; together they must stay inside the app's
 * own wait (FUNCTION_TIMEOUT_MS: 140 s, 120 s on phones with an older build),
 * or the student gets a dropped request instead of a plan.
 */
const MODEL_BUDGET_MS = 100_000;

Deno.serve(
  createHandler('generate-weekly-plan', async (req, { log, identify }) => {
    const startedAt = Date.now();
    const env = getEnv();
    const service = createServiceClient(env);
    const body = WeeklyPlanRequestSchema.parse(await readJson(req));

    // The cron job calls with the service key and names the user explicitly.
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    const isCron = sameSecret(token, env.SUPABASE_SERVICE_ROLE_KEY);
    if (isCron && !body.userId) throw new HttpError('bad_request', 'userId is required for service-role calls.');
    if (isCron && body.action !== 'generate') throw new HttpError('bad_request', 'The Monday job only generates.');
    const userId = isCron && body.userId ? body.userId : (await authenticate(req, env, service)).userId;
    identify(userId);

    const repo = new WeeklyPlanRepository(service, userId);

    if (body.action === 'apply') {
      if (!body.runId) throw new HttpError('bad_request', 'runId is required to apply a plan.');
      // Security R-16: the apply branch returned before the rate limit below.
      await enforceRateLimit(service, userId, 'weekly_plan_apply');
      const applied = await repo.applyRun(body.runId);
      log.info('applied', { userId, runId: body.runId, ...applied });
      const response: WeeklyPlanApplyResponse = {
        runId: body.runId,
        status: 'applied',
        created: applied.inserted,
        replaced: applied.deleted,
      };
      return jsonResponse(response);
    }

    // The Monday job is the server's own; only a student's taps count.
    if (!isCron) await enforceRateLimit(service, userId, 'weekly_plan');

    // The phone sends its own date; the Monday job sends none, and its "today"
    // is the student's own, in their time zone — never the server's UTC day.
    const today = body.today ?? (await repo.localToday());
    const settings = await readUserLlmSettings(service, userId);
    const preview = await previewWeek(
      { service, userId, env, log, settings },
      {
        today,
        weekOf: body.weekStart ?? today,
        day: body.day ?? null,
        mode: body.mode,
        request: body.request ?? null,
        source: isCron ? 'auto' : 'manual',
        deadline: startedAt + MODEL_BUDGET_MS,
        // "Haftayı planla" (the site's button) needs no AI at all: the templates name the work.
        phrase: body.phrase,
      },
    );
    if (preview.response.runId === null) return jsonResponse(preview.response);

    let response: WeeklyPlanResponse = preview.response;
    if (body.action === 'generate') {
      const applied = await repo.applyRun(preview.response.runId);
      response = { ...response, status: 'applied', created: applied.inserted, replaced: applied.deleted };
    }
    return jsonResponse(response);
  }),
);
