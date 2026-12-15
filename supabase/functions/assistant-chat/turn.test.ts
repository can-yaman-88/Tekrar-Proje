import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import { assistantStepSchemaFor, DEFAULT_ASSISTANT_CAPABILITIES } from '../_shared/contracts/assistant.contract.ts';
import { HttpError, LlmError } from '../_shared/errors.ts';
import { abandonLiveAnswers, AnswerWriter, fitCards } from './answer.ts';
import { citedHandles } from './citations.ts';
import {
  effectiveCapabilities,
  failureMessage,
  MAX_STEPS,
  mustBeFinal,
  OFFERED_CAPABILITIES,
  salvageStep,
  turnBudgetMs,
  typicalPace,
} from './turn.ts';

const WRITE = { ...DEFAULT_ASSISTANT_CAPABILITIES, write: true };

Deno.test('sunucunun sunmadığı anahtar kapalı sayılır ve modele söylenir', () => {
  const { capabilities, unavailable } = effectiveCapabilities({ write: true, web: true, files: false, mcp: true });
  assertEquals(capabilities.write, true);
  for (const key of unavailable) assertFalse(OFFERED_CAPABILITIES[key]);
  for (const key of ['web', 'mcp'] as const) {
    assertEquals(capabilities[key], OFFERED_CAPABILITIES[key]);
    assertEquals(unavailable.includes(key), !OFFERED_CAPABILITIES[key]);
  }
});

Deno.test('bozuk bir adım kurtarılır: liste öğe öğe, gerisi boş değerine', () => {
  const schema = assistantStepSchemaFor({ capabilities: WRITE, final: false });
  const salvaged = salvageStep(schema)({
    reply: 42,
    threadTitle: 'Fizik vizesi',
    telemetry: [
      { view: 'capacity', courseId: null, examId: null, topicId: null, taskId: null, days: 14 },
      { view: 'uydurma_görünüm', courseId: null, examId: null, topicId: null, taskId: null, days: null },
    ],
    taskChangeMode: 'hemen_uygula',
    taskReschedules: [{ taskId: 'T1', dueInDays: 2 }],
  });
  assert(salvaged);
  assertEquals(salvaged.data.reply, null);
  assertEquals(salvaged.data.threadTitle, 'Fizik vizesi');
  assertEquals(salvaged.data.telemetry?.length, 1);
  assertEquals(salvaged.data.taskChangeMode, 'none', 'okunamayan mod asla "apply" olmaz');
  assertEquals(salvaged.data.taskReschedules, [{ taskId: 'T1', dueInDays: 2 }]);
  assertEquals(salvaged.droppedItems, 1);
});

Deno.test('nesne olmayan cevap kurtarılmaz', () => {
  const schema = assistantStepSchemaFor({ capabilities: DEFAULT_ASSISTANT_CAPABILITIES, final: true });
  assertEquals(salvageStep(schema)(['reply']), null);
  assertEquals(salvageStep(schema)(null), null);
});

Deno.test('öğrenciye yalnızca üzerine bir şey yapabileceği hata söylenir', () => {
  assertEquals(
    failureMessage(new LlmError('invalid_output', 'HTTP 402', { hint: 'OpenRouter bakiyesi yetmedi.' })),
    'OpenRouter bakiyesi yetmedi.',
  );
  assertEquals(failureMessage(new HttpError('conflict', 'Bu sohbette bir cevap hâlâ yazılıyor.')), 'Bu sohbette bir cevap hâlâ yazılıyor.');
  assertEquals(failureMessage(new HttpError('internal', 'Database error during load tasks.')), 'Cevap yazılırken bir sorun çıktı. Tekrar dene.');
  assertEquals(failureMessage(new Error('boom')), 'Cevap yazılırken bir sorun çıktı. Tekrar dene.');
});

Deno.test('cevabın andığı tutamaçlar sırayla ve bir kez okunur; web kaynağı tutamaç değildir', () => {
  assertEquals(citedHandles('[K4] zayıf; [T12] cumaya alındı, [K4] yine. [W1] kaynak, [X3] değil, [T0] değil.'), ['K4', 'T12']);
});

Deno.test('kartlar sütuna sığmazsa en büyük kartın en uzun listesi yarıya iner', () => {
  const card = {
    type: 'workload_gap' as const,
    id: 'workload-1',
    title: 'İş yükü',
    until: '2026-10-20',
    workMinutes: 900,
    freeMinutes: 300,
    gapMinutes: 600,
    items: Array.from({ length: 100 }, (_, index) => ({
      taskId: '3f2c9a1e-7b4d-4c1a-9e8f-0a1b2c3d4e5f',
      handle: `T${index + 1}`,
      title: `Görev ${index} ${'x'.repeat(80)}`,
      dueDate: '2026-10-18',
      minutes: 30,
      daysLate: 0,
    })),
  };
  const fitted = fitCards([card], 5_000);
  const items = (fitted[0] as typeof card).items;
  assert(items.length < 100 && items.length > 0);
  assert(new TextEncoder().encode(JSON.stringify(fitted)).byteLength <= 5_000);
  assertEquals(card.items.length, 100, 'asıl kart değişmez');
});

Deno.test('izin her satırının kendi kimliği var: adımdan önceki iş adım 0', async () => {
  const writes: unknown[] = [];
  const client = {
    from: () => ({
      update: (fields: unknown) => {
        writes.push(fields);
        const chain = { eq: () => chain, in: () => chain, select: () => Promise.resolve({ data: [{ id: 'a' }], error: null }) };
        return chain;
      },
    }),
  } as unknown as ConstructorParameters<typeof AnswerWriter>[0];
  const answer = new AnswerWriter(client, 'u', 'a');
  await answer.run('context', 'Bağlam', [], () => Promise.resolve({ value: null }));
  answer.setStep(1);
  await answer.run('model', 'Model', [], () => Promise.resolve({ value: null }));
  assertEquals(answer.trace.map((entry) => entry.id), ['s0-1', 's1-1']);
  assert(answer.trace.every((entry) => entry.status === 'done'));
});

Deno.test('aynı adıma dönmek sayacı sıfırlamaz; kart, onu bulan satıra bağlanır', async () => {
  const client = {
    from: () => ({
      update: () => {
        const chain = { eq: () => chain, in: () => chain, select: () => Promise.resolve({ data: [{ id: 'a' }], error: null }) };
        return chain;
      },
    }),
  } as unknown as ConstructorParameters<typeof AnswerWriter>[0];
  const answer = new AnswerWriter(client, 'u', 'a');
  await answer.run('context', 'Bağlam', [], () => Promise.resolve({ value: null }));
  // Feynman's check runs before the first step, after the context.
  answer.setStep(0);
  await answer.run('feynman_review', 'Feynman', [], () => {
    answer.addCard({ type: 'quick_replies', id: 'replies-1', replies: [{ label: 'Devam', message: 'Devam' }] });
    return Promise.resolve({ value: null });
  });
  answer.setStep(1);
  await answer.run('model', 'Model', [], () => Promise.resolve({ value: null }));
  assertEquals(answer.trace.map((entry) => entry.id), ['s0-1', 's0-2', 's1-1']);
  assert(answer.trace.every((entry) => entry.status === 'done'));
  assertEquals(answer.trace.map((entry) => entry.cards), [[], ['replies-1'], []]);
});

Deno.test('cevap bütçesi dağıtımın duvar saatinden gelir', () => {
  assertEquals(turnBudgetMs({ EDGE_WALL_CLOCK_MS: 150_000 }), 138_000);
  assertEquals(turnBudgetMs({ EDGE_WALL_CLOCK_MS: 400_000 }), 388_000);
});

Deno.test('okuma adımı, ardından aynı yavaşlıkta bir son adım sığıyorsa başlar', () => {
  // A fast model: plenty of room for reads.
  assertFalse(mustBeFinal(1, 130_000, 6_000));
  // Too little left for anything but the reply, whatever the pace.
  assert(mustBeFinal(1, 30_000, 0));
  // A model that thinks for a minute: reading first would leave its reply no time.
  assert(mustBeFinal(1, 130_000, 60_000));
  // …but on a paid plan's budget it can read and still answer.
  assertFalse(mustBeFinal(1, 380_000, 60_000));
  assert(mustBeFinal(MAX_STEPS, 380_000, 0));
});

Deno.test('modelin hızı son üç cevabın ortancasıdır; yavaş bir öğleden sonra her şeyi bozmaz', () => {
  assertEquals(typicalPace([]), null);
  assertEquals(typicalPace([40_000]), 40_000);
  assertEquals(typicalPace([90_000, 8_000, 9_000, 120_000]), 9_000);
});

/** A service client that records every update and says the row is still running. */
function recordingClient(writes: Record<string, unknown>[]) {
  return {
    from: () => ({
      update: (fields: Record<string, unknown>) => {
        writes.push(structuredClone(fields));
        const chain = { eq: () => chain, in: () => chain, select: () => Promise.resolve({ data: [{ id: 'a' }], error: null }) };
        return chain;
      },
    }),
  } as unknown as ConstructorParameters<typeof AnswerWriter>[0];
}

Deno.test('uzun düşünen model sırasında satır nabızla güncellenir, geçen süre yazılır', async () => {
  const writes: Record<string, unknown>[] = [];
  const answer = new AnswerWriter(recordingClient(writes), 'u', 'a');
  answer.startHeartbeat(10);
  try {
    answer.setStep(1);
    await answer.run('model', 'Model düşünüyor (adım 1)', [], async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { value: null };
    });
  } finally {
    answer.stopHeartbeat();
  }
  const beats = writes.filter((fields) => !('cards' in fields));
  assert(beats.length >= 2, `nabız yazıldı (${beats.length})`);
  const running = beats
    .map((fields) => (fields.tool_calls as { status: string; ms: number | null }[])[0])
    .filter((entry) => entry?.status === 'running');
  assert(running.some((entry) => (entry?.ms ?? 0) > 0), 'çalışan adımın şimdiye kadarki süresi');
  const after = writes.length;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assertEquals(writes.length, after, 'durdurulan nabız bir daha yazmaz');
});

Deno.test('işçi kapanırken yazılmakta olan cevap başarısız diye işaretlenir', async () => {
  const writes: Record<string, unknown>[] = [];
  const answer = new AnswerWriter(recordingClient(writes), 'u', 'a');
  answer.startHeartbeat(60_000);
  answer.start('model', 'Model düşünüyor (adım 1)');
  await abandonLiveAnswers('Süre doldu.');
  const last = writes.at(-1);
  assertEquals(last?.status, 'failed');
  assertEquals(last?.error_message, 'Süre doldu.');
  assertEquals((last?.tool_calls as { status: string }[])[0]?.status, 'failed');
  // Told once: a second shutdown signal finds nothing live.
  const count = writes.length;
  await abandonLiveAnswers('Süre doldu.');
  assertEquals(writes.length, count);
});

Deno.test('hafıza yalnızca yazma izni açıkken yazılır ya da silinir (R-05)', async () => {
  const source = await Deno.readTextFile(new URL('./turn.ts', import.meta.url));
  const gate = source.indexOf('if (capabilities.write) {');
  const call = source.indexOf('manageMemories(ctx,');
  assert(gate > 0 && call > gate, 'manageMemories yazma kapısının içinde olmalı');
  assertEquals(source.split('manageMemories(ctx,').length, 2, 'manageMemories tek yerden çağrılmalı');
});
