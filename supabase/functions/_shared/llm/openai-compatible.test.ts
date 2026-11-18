// OpenRouter prices a request at its worst case before answering it. These
// check that a check-in reserves only what it needs, and that a balance which
// cannot cover the reservation — but can cover the answer — still gets one.
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { z } from 'zod';
import { LlmError } from '../errors.ts';
import { affordableTokensFrom, THOUGHT_OUT_HINT } from './fetch-with-retry.ts';
import { OpenAiCompatibleProvider, userContent } from './openai-compatible.ts';

const Schema = z.object({ ok: z.boolean() });

const provider = (timeoutMs = 5_000) =>
  new OpenAiCompatibleProvider({
    name: 'openrouter',
    apiKey: 'test',
    model: 'test/model',
    timeoutMs,
    maxOutputTokens: 8_192,
    baseUrl: 'https://example.invalid/api/v1',
  });

const completion = () =>
  new Response(
    JSON.stringify({
      model: 'test/model',
      choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
      usage: { prompt_tokens: 120, completion_tokens: 7, total_tokens: 127 },
    }),
    { status: 200 },
  );
const noCredit = (afford: number) =>
  new Response(
    JSON.stringify({
      error: {
        code: 402,
        message: `This request requires more credits, or fewer max_tokens. You requested up to 3072 tokens, but can only afford ${afford}.`,
      },
    }),
    { status: 402 },
  );

/** The model thought until the limit and had nothing left for the answer. */
const thoughtOut = (reasoningTokens: number) =>
  new Response(
    JSON.stringify({
      model: 'test/model',
      choices: [{ finish_reason: 'length', message: { content: '' } }],
      usage: { completion_tokens: reasoningTokens, completion_tokens_details: { reasoning_tokens: reasoningTokens } },
    }),
    { status: 200 },
  );

/** Replaces fetch for one test, recording every max_tokens it was asked for, and every body. */
function stubFetch(responses: Response[]): { limits: number[]; bodies: Record<string, unknown>[]; restore: () => void } {
  const original = globalThis.fetch;
  const limits: number[] = [];
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    limits.push(body.max_tokens);
    const next = responses.shift();
    return Promise.resolve(next ?? new Response('{}', { status: 500 }));
  }) as typeof fetch;
  return { limits, bodies, restore: () => (globalThis.fetch = original) };
}

Deno.test('istek kendi çıktı sınırını ister, dağıtımın sınırını aşmadan', async () => {
  const stub = stubFetch([completion()]);
  try {
    const result = await provider().generateStructured({
      system: 's',
      user: 'u',
      schema: Schema,
      schemaName: 'test',
      maxOutputTokens: 3_072,
    });
    assertEquals(result.data, { ok: true });
    assertEquals(result.outputTokens, 7);
    assertEquals(stub.limits, [3_072]);
  } finally {
    stub.restore();
  }
});

Deno.test('402: bakiye cevaba yetiyorsa sınır düşürülüp bir kez daha sorulur', async () => {
  const stub = stubFetch([noCredit(2_100), completion()]);
  try {
    const result = await provider().generateStructured({
      system: 's',
      user: 'u',
      schema: Schema,
      schemaName: 'test',
      maxOutputTokens: 3_072,
    });
    assertEquals(result.data, { ok: true });
    assertEquals(stub.limits, [3_072, 2_068]);
  } finally {
    stub.restore();
  }
});

Deno.test('402: bakiye bir cevaba bile yetmiyorsa ret, öğrencinin anlayacağı ipucuyla kalır', async () => {
  const stub = stubFetch([noCredit(400)]);
  try {
    const error = await assertRejects(
      () => provider().generateStructured({ system: 's', user: 'u', schema: Schema, schemaName: 'test' }),
      LlmError,
    );
    assertEquals(error.hint, 'OpenRouter bakiyesi bu istek için yetmedi. Hesabına kredi ekleyip tekrar dene.');
    assertEquals(stub.limits, [8_192]);
  } finally {
    stub.restore();
  }
});

Deno.test('düşünürken sınırı dolduran model daha az düşünerek bir kez daha sorulur', async () => {
  const stub = stubFetch([thoughtOut(6_000), completion()]);
  try {
    const result = await provider(30_000).generateStructured({
      system: 's',
      user: 'u',
      schema: Schema,
      schemaName: 'test',
      maxOutputTokens: 6_000,
    });
    assertEquals(result.data, { ok: true });
    assertEquals(stub.bodies[0]?.reasoning, undefined, 'ilk istek modelin kendi ayarıyla');
    assertEquals(stub.bodies[1]?.reasoning, { effort: 'low' });
    assertEquals(stub.limits, [6_000, 6_000]);
  } finally {
    stub.restore();
  }
});

Deno.test('yine düşünüp tükenirse öğrenciye ne olduğu söylenir', async () => {
  const stub = stubFetch([thoughtOut(6_000), thoughtOut(6_000)]);
  try {
    const error = await assertRejects(
      () => provider(30_000).generateStructured({ system: 's', user: 'u', schema: Schema, schemaName: 'test' }),
      LlmError,
    );
    assertEquals(error.hint, THOUGHT_OUT_HINT);
    assertEquals(stub.bodies.length, 2);
  } finally {
    stub.restore();
  }
});

Deno.test('vakit yetmiyorsa ikinci kez sorulmaz; düşünmeden kesilen cevap da sorulmaz', async () => {
  const late = stubFetch([thoughtOut(6_000)]);
  try {
    const error = await assertRejects(
      () => provider(5_000).generateStructured({ system: 's', user: 'u', schema: Schema, schemaName: 'test' }),
      LlmError,
    );
    assertEquals(error.hint, THOUGHT_OUT_HINT);
    assertEquals(late.bodies.length, 1);
  } finally {
    late.restore();
  }

  const plain = stubFetch([thoughtOut(0)]);
  try {
    const error = await assertRejects(
      () => provider(30_000).generateStructured({ system: 's', user: 'u', schema: Schema, schemaName: 'test' }),
      LlmError,
    );
    assertEquals(error.hint, undefined);
    assertEquals(plain.bodies.length, 1);
  } finally {
    plain.restore();
  }
});

Deno.test('402 gövdesindeki karşılanabilir token sayısı okunur', () => {
  assertEquals(affordableTokensFrom('You requested up to 8192 tokens, but can only afford 5301.'), 5_301);
  assertEquals(affordableTokensFrom('Insufficient credits'), null);
});

Deno.test('a PDF travels as a file part after the text and the pictures', () => {
  const content = userContent(
    'oku',
    [{ mimeType: 'image/png', base64: 'aW1n' }],
    [{ mimeType: 'application/pdf', base64: 'cGRm', filename: 'notlar.pdf' }],
  );
  assertEquals(content, [
    { type: 'text', text: 'oku' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,aW1n' } },
    { type: 'file', file: { filename: 'notlar.pdf', file_data: 'data:application/pdf;base64,cGRm' } },
  ]);
  assertEquals(userContent('yalnızca metin', undefined, []), 'yalnızca metin');
});

// --- Thinking level -----------------------------------------------------------

const withEffort = (name: 'openrouter' | 'openai', effort: 'none' | 'minimal' | 'low' | 'high' | 'max' | null) =>
  new OpenAiCompatibleProvider({
    name,
    apiKey: 'test',
    model: 'test/model',
    timeoutMs: 30_000,
    maxOutputTokens: 8_192,
    baseUrl: 'https://example.invalid/api/v1',
    effort,
  });
const refused = () => new Response('{"error":{"message":"reasoning effort none is not supported for this model"}}', { status: 400 });
const ask = (llm: OpenAiCompatibleProvider) => llm.generateStructured({ system: 's', user: 'u', schema: Schema, schemaName: 'test' });

Deno.test('düşünme seviyesi OpenRouter’a reasoning.effort olarak gider; seçilmemişse hiçbir şey gitmez', async () => {
  const stub = stubFetch([completion(), completion()]);
  try {
    await ask(withEffort('openrouter', 'high'));
    await ask(withEffort('openrouter', null));
    assertEquals(stub.bodies[0]?.reasoning, { effort: 'high' });
    assertEquals('reasoning' in (stub.bodies[1] ?? {}), false);
  } finally {
    stub.restore();
  }
});

Deno.test('OpenAI’da en üst seviye xhigh’tır: max xhigh olarak gider', async () => {
  const stub = stubFetch([completion()]);
  try {
    await ask(withEffort('openai', 'max'));
    assertEquals(stub.bodies[0]?.reasoning_effort, 'xhigh');
  } finally {
    stub.restore();
  }
});

Deno.test('model seviyeyi reddederse bir kez seviyesiz sorulur ve bu söylenir', async () => {
  const stub = stubFetch([refused(), completion()]);
  try {
    const result = await ask(withEffort('openrouter', 'none'));
    assertEquals(result.data, { ok: true });
    assertEquals(result.effortIgnored, true);
    assertEquals(stub.bodies.length, 2);
    assertEquals('reasoning' in (stub.bodies[1] ?? {}), false);
  } finally {
    stub.restore();
  }
});

Deno.test('seviye gönderilmemişken gelen 400 olduğu gibi kalır: tekrar denenmez', async () => {
  const stub = stubFetch([refused(), completion()]);
  try {
    await assertRejects(() => ask(withEffort('openrouter', null)), LlmError);
    assertEquals(stub.bodies.length, 1);
  } finally {
    stub.restore();
  }
});

Deno.test('zaten az düşünmesi istenmişken düşünmekten cevapsız kalan, daha az düşünmeye zorlanmaz', async () => {
  const stub = stubFetch([thoughtOut(8_000), completion()]);
  try {
    await assertRejects(() => ask(withEffort('openrouter', 'minimal')), LlmError, 'reasoning tokens');
    assertEquals(stub.bodies.length, 1);
  } finally {
    stub.restore();
  }
});

Deno.test('yüksek seviyede düşünmekten cevapsız kalan, düşük seviyeyle bir kez daha sorulur', async () => {
  const stub = stubFetch([thoughtOut(8_000), completion()]);
  try {
    const result = await ask(withEffort('openrouter', 'high'));
    assertEquals(result.data, { ok: true });
    assertEquals(stub.bodies[1]?.reasoning, { effort: 'low' });
  } finally {
    stub.restore();
  }
});

Deno.test('seçilen seviye modelin aldığı en yakın seviyeye taşınır; düşünmeyen modele hiçbir şey gitmez', async () => {
  const stub = stubFetch([completion(), completion()]);
  const levelled = new OpenAiCompatibleProvider({
    name: 'openrouter',
    apiKey: 'test',
    model: 'openai/gpt-5-mini',
    timeoutMs: 30_000,
    maxOutputTokens: 8_192,
    baseUrl: 'https://example.invalid/api/v1',
    effort: 'max',
    reasoningOf: () => Promise.resolve({ mode: 'levels', efforts: ['minimal', 'low', 'medium', 'high'], defaultEffort: 'medium' }),
  });
  const plain = new OpenAiCompatibleProvider({
    name: 'openrouter',
    apiKey: 'test',
    model: 'openai/gpt-4.1-mini',
    timeoutMs: 30_000,
    maxOutputTokens: 8_192,
    baseUrl: 'https://example.invalid/api/v1',
    effort: 'high',
    reasoningOf: () => Promise.resolve(null),
  });
  try {
    await ask(levelled);
    await ask(plain);
    assertEquals(stub.bodies[0]?.reasoning, { effort: 'high' });
    assertEquals('reasoning' in (stub.bodies[1] ?? {}), false);
  } finally {
    stub.restore();
  }
});
