// POST /functions/v1/note-coach
//   { action: 'review', noteId, focus? }  → the Feynman check of a note: remarks on its blocks
//                                           (wrong / missing / unclear) with the smallest rewrite
//
// The note is read with the student's own JWT (RLS); nothing is written here.
// The app shows each suggestion as a change in the note and writes the ones
// the student accepts through write_note_body(…, 'assistant'), which keeps a
// version first. The model is the student's own, counted against the
// `note_coach` allowance.
import { NoteCoachRequestSchema, NoteReviewDraftSchema, type NoteReviewResponse } from '../_shared/contracts/note-coach.contract.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError } from '../_shared/errors.ts';
import { createHandler, jsonResponse, readJson } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { buildReviewPrompt, cleanReview, REVIEW_SYSTEM } from './review.ts';

/** Room for a thinking model's reasoning and up to eight rewritten blocks. */
const MAX_OUTPUT_TOKENS = 12_000;

Deno.serve(
  createHandler('note-coach', async (req, { log, identify }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId, userClient } = await authenticate(req, env, service);
    identify(userId);
    const body = NoteCoachRequestSchema.parse(await readJson(req));

    const { data: note, error } = await userClient
      .from('notes')
      .select('id, title, body, kind, topic:topics!notes_topic_fk(title), course:courses!notes_course_fk(name, code)')
      .eq('id', body.noteId)
      .maybeSingle();
    if (error) throw new HttpError('internal', 'Database error during load note.', { cause: error });
    if (!note) throw new HttpError('not_found', 'Not bulunamadı.');

    const empty = (reason: NoteReviewResponse['reason'], message: string | null, blocks = 0): NoteReviewResponse => ({
      noteId: note.id,
      reason,
      summary: null,
      items: [],
      blocks,
      blocksRead: 0,
      model: null,
      message,
    });
    if (note.body.trim().length < 20) return jsonResponse(empty('empty', 'Not kontrol edilecek kadar uzun değil.'));

    const built = buildReviewPrompt({
      title: note.title,
      kind: note.kind,
      body: note.body,
      topic: note.topic?.title ?? null,
      course: note.course ? (note.course.code ? `${note.course.code} ${note.course.name}` : note.course.name) : null,
      focus: body.focus,
    });

    try {
      await enforceRateLimit(service, userId, 'note_coach');
    } catch (limit) {
      if (limit instanceof HttpError && limit.code === 'rate_limited') return jsonResponse(empty('unavailable', limit.message, built.blocks.length));
      throw limit;
    }

    const started = Date.now();
    try {
      const settings = await readUserLlmSettings(service, userId);
      const llm = createLlmProvider(env, settings.model, settings.apiKey, settings.effort);
      const result = await llm.generateStructured({
        system: REVIEW_SYSTEM,
        user: built.prompt,
        schema: NoteReviewDraftSchema,
        schemaName: 'note_review',
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      });
      const clean = cleanReview(result.data, built);
      log.info('note_reviewed', { model: result.model, blocks: built.blocks.length, read: built.read, items: clean.items.length, ms: Date.now() - started });
      const response: NoteReviewResponse = {
        noteId: note.id,
        reason: 'ok',
        summary: clean.summary,
        items: clean.items,
        blocks: built.blocks.length,
        blocksRead: built.read,
        model: result.model,
        message: null,
      };
      return jsonResponse(response);
    } catch (failure) {
      log.error('note_review_failed', { message: failure instanceof Error ? failure.message : String(failure), ms: Date.now() - started });
      return jsonResponse(empty('unavailable', 'Model şu an cevap vermedi. Biraz sonra yeniden dene.', built.blocks.length));
    }
  }),
);
