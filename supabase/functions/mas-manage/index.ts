// POST /functions/v1/mas-manage
//   { action: 'assist', text, today } → a short answer and MAS task proposals
//   { action: 'breakdown', … }        → a monthly goal's four weeks, named
//   { action: 'milestone_tasks', … }  → names for the tasks a milestone is spread into
//   { action: 'scratch_tasks', … }    → tasks for a project's pool, read from its scratchpad
//
// MAS side of the glass wall: it reads the student's MAS lists and, read-only,
// the study side's tasks and exams to steer its advice and to find a month's
// exam weeks. It writes nothing at all — the app writes the proposals the
// student accepts and the plans it saves, into MAS tables only. The model runs
// on the student's chosen model and key, counted against the `mas_assist`
// allowance (the command box) or the `mas_plan` one (goals, milestones and the
// scratchpad).
import { MasManageRequestSchema } from '../_shared/contracts/mas.contract.ts';
import { effortRank, type ReasoningEffort } from '../_shared/domain/reasoning-effort.ts';
import { getEnv } from '../_shared/env.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { assist, type AssistDeps } from './assist.ts';
import { loadBreakdownContext, loadMasContext, loadMilestoneTasksContext, loadScratchContext } from './load.ts';
import { breakdown, nameMilestoneTasks } from './plan.ts';
import { scratchTasks } from './scratch.ts';

const TIMEOUT_MS = 60_000;

/** A few sentences and a list: the student's thinking level, but no higher than low. */
const quickEffort = (effort: ReasoningEffort | null): ReasoningEffort | null =>
  effort !== null && effortRank(effort) > effortRank('low') ? 'low' : effort;

Deno.serve(
  createHandler('mas-manage', async (req, { log, identify }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId, userClient } = await authenticate(req, env, service);
    identify(userId);
    const body = MasManageRequestSchema.parse(await readJson(req));
    const deps = async (): Promise<AssistDeps> => {
      const settings = await readUserLlmSettings(service, userId);
      return {
        llm: () =>
          createLlmProvider(
            { ...env, LLM_TIMEOUT_MS: Math.min(env.LLM_TIMEOUT_MS, TIMEOUT_MS) },
            settings.model,
            settings.apiKey,
            quickEffort(settings.effort),
          ),
        log,
      };
    };

    switch (body.action) {
      case 'assist': {
        await enforceRateLimit(service, userId, 'mas_assist');
        const started = Date.now();
        const [context, assistDeps] = await Promise.all([loadMasContext(userClient, body.today), deps()]);
        const result = await assist(context, body.text, assistDeps);
        log.info('assisted', { source: result.source, proposals: result.proposals.length, ms: Date.now() - started });
        return jsonResponse(result);
      }
      case 'breakdown': {
        await enforceRateLimit(service, userId, 'mas_plan');
        const [context, planDeps] = await Promise.all([loadBreakdownContext(userClient, body), deps()]);
        const result = await breakdown(context, planDeps);
        log.info('broken_down', { source: result.source, examWeeks: result.weeks.filter((week) => week.isExamWeek).length });
        return jsonResponse(result);
      }
      case 'milestone_tasks': {
        await enforceRateLimit(service, userId, 'mas_plan');
        const [context, planDeps] = await Promise.all([loadMilestoneTasksContext(userClient, body), deps()]);
        const result = await nameMilestoneTasks(context, planDeps);
        log.info('milestone_tasks_named', { source: result.source, tasks: result.tasks.length });
        return jsonResponse(result);
      }
      case 'scratch_tasks': {
        await enforceRateLimit(service, userId, 'mas_plan');
        const [context, planDeps] = await Promise.all([loadScratchContext(userClient, body), deps()]);
        const result = await scratchTasks(context, planDeps);
        log.info('scratch_tasks_drawn', { source: result.source, tasks: result.tasks.length });
        return jsonResponse(result);
      }
    }
  }),
);
