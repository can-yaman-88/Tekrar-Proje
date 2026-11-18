// POST /functions/v1/card-writer
//   { action: 'mistakes', mistakeIds? }   → mistake-book entries as engineering cards
//                                           (named: the student's "Karta çevir";
//                                           none: what "Otomatik kart" left waiting)
//   { action: 'repair', cardId, mode }    → "Bu kart kötü": the card rewritten (one)
//                                           or split (two) — a preview, saved by the
//                                           app through replace_card
//
// Reads are the caller's own (RLS); cards and the entries' marks are written
// with the service role, filtered by the caller's id. A model writes, code
// checks what it wrote (_shared/cards/engineering.ts). Both answers can take
// a while, so the response is kept alive and reports its own failures.
import { CardWriterRequestSchema } from '../_shared/contracts/cards.contract.ts';
import { getEnv } from '../_shared/env.ts';
import { HttpError, LlmError } from '../_shared/errors.ts';
import { createHandler, keepAliveJsonResponse, readJson } from '../_shared/http.ts';
import { createLlmProvider } from '../_shared/llm/index.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { authenticate, createServiceClient } from '../_shared/supabase.ts';
import { readUserLlmSettings } from '../_shared/user-model.ts';
import { writeMistakeCards } from './mistakes.ts';
import { describeRepair, repairCard } from './repair.ts';

Deno.serve(
  createHandler('card-writer', async (req, { log, identify, requestId }) => {
    const env = getEnv();
    const service = createServiceClient(env);
    const { userId, userClient } = await authenticate(req, env, service);
    identify(userId);
    const body = CardWriterRequestSchema.parse(await readJson(req));
    await enforceRateLimit(service, userId, 'cards');
    const settings = await readUserLlmSettings(service, userId);
    const llm = () => createLlmProvider(env, settings.model, settings.apiKey, settings.effort);

    const messageOf = (error: unknown): { code: string; message: string } => {
      const http = error instanceof HttpError ? error : error instanceof LlmError ? error.toHttpError() : null;
      return { code: http?.code ?? 'internal', message: http?.message ?? 'Kartlar yazılırken bir sorun çıktı. Tekrar dene.' };
    };
    const failed = (event: string) => (error: unknown) => {
      log.error(event, { message: error instanceof Error ? error.message : String(error) });
      return { error: { ...messageOf(error), requestId } };
    };

    switch (body.action) {
      case 'mistakes':
        return keepAliveJsonResponse(async () => {
          const started = Date.now();
          const result = await writeMistakeCards({ service, user: userClient, userId, llm }, body.mistakeIds);
          log.info('mistake_cards', { asked: body.mistakeIds?.length ?? 'pending', ...result, ms: Date.now() - started });
          return result;
        }, failed('mistake_cards_failed'));

      case 'repair':
        return keepAliveJsonResponse(async () => {
          const started = Date.now();
          const result = await repairCard({ user: userClient, llm }, body.cardId, body.mode);
          log.info('card_repaired', { cardId: body.cardId, mode: body.mode, cards: describeRepair(result.cards), ms: Date.now() - started });
          return result;
        }, failed('card_repair_failed'));
    }
  }),
);
