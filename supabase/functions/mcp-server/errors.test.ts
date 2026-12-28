import { assert, assertEquals } from 'jsr:@std/assert@1';
import { z } from 'zod';
import { HttpError } from '../_shared/errors.ts';
import {
  answerStructured,
  errorStructured,
  formatItemResults,
  MCP_ERROR_CODES,
  McpToolError,
  normalizeToolError,
  okStructured,
} from './errors.ts';
import { type IdempotencyBackend, runWithIdempotency } from './run.ts';
import type { IdempotencyRecord } from './store.ts';

Deno.test('MCP_ERROR_CODES lists the 14 K6 error codes, AMBIGUOUS_CODE (1.5) and MODULE_CLOSED', () => {
  assertEquals(MCP_ERROR_CODES.length, 16);
  for (const code of [
    'NOT_FOUND',
    'INVALID_PARAMS',
    'AMBIGUOUS_DATE',
    'AMBIGUOUS_CODE',
    'WRITE_DISABLED',
    'MODULE_CLOSED',
    'EMPTY_PLAN',
    'TASK_IS_GROUP',
    'VERSION_CONFLICT',
    'DUPLICATE_EXAM',
    'FILE_TOO_LARGE',
    'RENDER_FAILED',
    'SESSION_EXPIRED',
    'LOCK_BUSY',
    'RATE_LIMITED',
    'INTERNAL_ERROR',
  ] as const) {
    assert(MCP_ERROR_CODES.includes(code), code);
  }
});

Deno.test('okStructured and errorStructured wrap payloads in K6 shape', () => {
  assertEquals(okStructured({ count: 3 }), { ok: true, count: 3 });

  const err = new McpToolError('TASK_IS_GROUP', 'Grup görevi.', {
    details: { task: 'T1' },
    retryable: false,
  });
  assertEquals(errorStructured(err), {
    ok: false,
    error: {
      code: 'TASK_IS_GROUP',
      message: 'Grup görevi.',
      details: { task: 'T1' },
      retryable: false,
    },
  });
});

Deno.test('a finished call always carries its words in the structured part, whatever the tool put there', () => {
  assertEquals(answerStructured('Planın hazır.'), { ok: true, text: 'Planın hazır.' });
  assertEquals(answerStructured('3 sınav\n[kart A1:c1]', { counts: { S: 3 } }), {
    ok: true,
    counts: { S: 3 },
    text: '3 sınav\n[kart A1:c1]',
  });
  // A tool's own field of the same name never hides what the AI has to read.
  assertEquals(answerStructured('bütün cevap', { text: 'yalnız bir parçası' }).text, 'bütün cevap');
});

Deno.test('normalizeToolError maps McpToolError, HttpError, ZodError, and unknown errors', () => {
  const direct = new McpToolError('AMBIGUOUS_DATE', 'Çift tarih');
  assertEquals(normalizeToolError(direct), direct);

  const notFound = normalizeToolError(new HttpError('not_found', 'Yok'));
  assertEquals(notFound.code, 'NOT_FOUND');
  assertEquals(notFound.retryable, false);

  const rate = normalizeToolError(new HttpError('rate_limited', 'Çok sık'));
  assertEquals(rate.code, 'RATE_LIMITED');
  assertEquals(rate.retryable, true);

  const upstream = normalizeToolError(new HttpError('llm_unavailable', 'Model yanıt vermedi'));
  assertEquals(upstream.code, 'INTERNAL_ERROR');
  assertEquals(upstream.retryable, true);

  const parsed = z.object({ count: z.number().int() }).safeParse({ count: 'abc' });
  assert(!parsed.success);
  const zodMapped = normalizeToolError(parsed.error);
  assertEquals(zodMapped.code, 'INVALID_PARAMS');
  assertEquals(zodMapped.retryable, false);
  assert(Array.isArray((zodMapped.details as { issues?: unknown[] } | undefined)?.issues));

  const unknown = normalizeToolError(new Error('boom'));
  assertEquals(unknown.code, 'INTERNAL_ERROR');
  assertEquals(unknown.retryable, true);
});

Deno.test('formatItemResults formats applied, skipped, and rejected entries clearly', () => {
  const out = formatItemResults([
    { index: 0, input: 'addWork[0]', status: 'applied', handle: 'T9' },
    { index: 1, input: 'addWork[1]', status: 'skipped', reason: 'Zaten açık' },
    { index: 2, input: 'addWork[2]', status: 'rejected', reason: 'Konu bulunamadı' },
  ]);
  assert(out.includes('✓ addWork[0] → [T9]'));
  assert(out.includes('⊘ addWork[1] — Zaten açık'));
  assert(out.includes('✗ addWork[2] — Konu bulunamadı'));
});

Deno.test('runWithIdempotency replays cached results with replayed=true and skips caching retryable errors', async () => {
  const store = new Map<string, IdempotencyRecord>();
  const backend: IdempotencyBackend = {
    readIdempotency(toolName, requestId) {
      return Promise.resolve(store.get(`${toolName}:${requestId}`) ?? null);
    },
    writeIdempotency(toolName, requestId, record) {
      store.set(`${toolName}:${requestId}`, record);
      return Promise.resolve();
    },
  };

  let runs = 0;
  const first = await runWithIdempotency(
    backend,
    { toolName: 'change_tasks', requestId: 'req-1' },
    () => {
      runs++;
      return Promise.resolve({
        result: { text: 'Uygulandı', isError: false, structuredContent: okStructured({ diff: ['T1'] }) },
        retryable: false,
      });
    },
    (cached) => ({ text: cached.text, isError: cached.isError, structuredContent: cached.structuredContent }),
  );
  assertEquals(runs, 1);
  assertEquals(first.replayed, undefined);
  assertEquals(first.structuredContent, { ok: true, diff: ['T1'] });

  // Same requestId replays cached response without executing again.
  const second = await runWithIdempotency(
    backend,
    { toolName: 'change_tasks', requestId: 'req-1' },
    () => {
      runs++;
      return Promise.resolve({
        result: { text: 'Should not run', isError: false, structuredContent: okStructured({}) },
      });
    },
    (cached) => ({ text: cached.text, isError: cached.isError, structuredContent: cached.structuredContent }),
  );
  assertEquals(runs, 1);
  assertEquals(second.replayed, true);
  assertEquals(second.text, 'Uygulandı');
  assertEquals(second.structuredContent, { ok: true, diff: ['T1'], replayed: true });

  // Retryable error is NOT cached, so next retry executes cleanly.
  let retryableRuns = 0;
  const fail = await runWithIdempotency(
    backend,
    { toolName: 'change_tasks', requestId: 'req-retry' },
    () => {
      retryableRuns++;
      return Promise.resolve({
        result: {
          text: 'Meşgul',
          isError: true,
          structuredContent: errorStructured(new McpToolError('LOCK_BUSY', 'Meşgul', { retryable: true })),
        },
        retryable: true,
      });
    },
    (cached) => ({ text: cached.text, isError: cached.isError, structuredContent: cached.structuredContent }),
  );
  assertEquals(fail.isError, true);
  assertEquals(retryableRuns, 1);
  assertEquals(store.has('change_tasks:req-retry'), false);

  const recovered = await runWithIdempotency(
    backend,
    { toolName: 'change_tasks', requestId: 'req-retry' },
    () => {
      retryableRuns++;
      return Promise.resolve({
        result: { text: 'Oldu', isError: false, structuredContent: okStructured({ ok2: 1 }) },
        retryable: false,
      });
    },
    (cached) => ({ text: cached.text, isError: cached.isError, structuredContent: cached.structuredContent }),
  );
  assertEquals(retryableRuns, 2);
  assertEquals(recovered.isError, false);
  assertEquals(store.has('change_tasks:req-retry'), true);
});
