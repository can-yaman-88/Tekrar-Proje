// POST /functions/v1/session-coach
//   { action: 'briefing', taskId }   → Kokpit: a focus note (≤ 2 sentences) for the session about to start
//   { action: 'question', taskId, trigger, estimateMinutes, actualMinutes }
//                                    → Yarış Mühendisi: one question that leaves the diagnosis to the student
//   { action: 'label', debriefId }   → a 2–4 word label for a saved note (and its mistake-book entry)
//
// Reads are the student's own (RLS); the label is written with the service
// role, filtered by their id. The model runs on the student's chosen model and
// their own OpenRouter key when they have one, counted against the
// `session_coach` allowance. It never changes a task, and the note itself is
// written by the app (record_session_debrief) — offline too.
import { DebriefCauseSchema, type DebriefLabelResponse, SessionCoachRequestSchema } from '../_shared/contracts/session-coach.contract.ts';
import { effortRank, type ReasoningEffort } from '../_shared/domain/reasoning-effort.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { briefing, type CoachDeps, label, question } from './actions.ts';
import { loadBriefingContext, loadTask } from './load.ts';

/** A note read before a session is no use after it: the model gets this long, at most. */
const TIMEOUT_MS = { briefing: 45_000, question: 30_000, label: 60_000 } as const;

/** Two sentences are not worth a long think: the student's thinking level, but no higher than low. */
const quickEffort = (effort: ReasoningEffort | null): ReasoningEffort | null =>
  effort !== null && effortRank(effort) > effortRank('low') ? 'low' : effort;

Deno.serve(
  createHandler('session-coach', async (req, { log, identify }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId, userClient } = await authenticate(req, env, service);
    identify(userId);
    const body = SessionCoachRequestSchema.parse(await readJson(req));

    const settings = await readUserLlmSettings(service, userId);
    const deps: CoachDeps = {
      llm: () =>
        createLlmProvider(
          { ...env, LLM_TIMEOUT_MS: Math.min(env.LLM_TIMEOUT_MS, TIMEOUT_MS[body.action]) },
          settings.model,
          settings.apiKey,
          quickEffort(settings.effort),
        ),
      allow: async () => {
        try {
          await enforceRateLimit(service, userId, 'session_coach');
          return true;
        } catch (error) {
          if (error instanceof HttpError && error.code === 'rate_limited') return false;
          throw error;
        }
      },
      log,
    };

    switch (body.action) {
      case 'briefing': {
        const started = Date.now();
        const context = await loadBriefingContext(userClient, body.taskId);
        const result = await briefing(context, deps);
        log.info('briefing', { reason: result.reason, ...result.history, ms: Date.now() - started });
        return jsonResponse(result);
      }

      case 'question': {
        const started = Date.now();
        const base = await loadTask(userClient, body.taskId);
        const result = await question(base, body, deps);
        log.info('question', { trigger: body.trigger, source: result.source, ms: Date.now() - started });
        return jsonResponse(result);
      }

      case 'label': {
        const { data: note, error } = await userClient
          .from('session_debriefs')
          .select('id, body, cause, label, mistake_id, topic:topics!session_debriefs_topic_fk(title, course:courses!topics_course_fk(name, code))')
          .eq('id', body.debriefId)
          .maybeSingle();
        if (error) throw new HttpError('internal', 'Database error during load note.', { cause: error });
        if (!note) throw new HttpError('not_found', 'Not bulunamadı.');

        const kept: DebriefLabelResponse = { debriefId: note.id, label: note.label, mistakeLabelled: false };
        if (!note.body || note.label) return jsonResponse(kept);
        const course = note.topic.course;
        const named = await label(
          {
            topic: note.topic.title,
            course: course.code ? `${course.code} ${course.name}` : course.name,
            cause: DebriefCauseSchema.safeParse(note.cause).data ?? null,
            body: note.body,
          },
          deps,
        );
        if (named === null) return jsonResponse(kept);

        const { error: labelError } = await service
          .from('session_debriefs')
          .update({ label: named })
          .eq('id', note.id)
          .eq('user_id', userId);
        if (labelError) throw new HttpError('internal', 'Database error during save label.', { cause: labelError });
        // The entry's own label only where it has none: the student's (or an earlier one) stays.
        let mistakeLabelled = false;
        if (note.mistake_id) {
          const { data: labelled, error: conceptError } = await service
            .from('topic_mistakes')
            .update({ concept: named })
            .eq('id', note.mistake_id)
            .eq('user_id', userId)
            .is('concept', null)
            .select('id');
          if (conceptError) log.error('mistake_label_failed', { message: conceptError.message });
          mistakeLabelled = (labelled ?? []).length > 0;
        }
        log.info('label', { chars: named.length, mistakeLabelled });
        const result: DebriefLabelResponse = { debriefId: note.id, label: named, mistakeLabelled };
        return jsonResponse(result);
      }
    }
  }),
);
