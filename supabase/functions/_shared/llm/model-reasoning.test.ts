import { assertEquals } from 'jsr:@std/assert@1';
import { catalogueReasoning, forgetCatalogue } from './model-reasoning.ts';

function stubCatalogue(status = 200): { calls: () => number; restore: () => void } {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (() => {
    calls++;
    const data = [
      { id: 'openai/gpt-5-mini', reasoning: { mandatory: true, supported_efforts: ['high', 'medium', 'low', 'minimal'], default_effort: 'medium' } },
      { id: 'openai/gpt-4.1-mini' },
      { id: 'odd/model', reasoning: 'garbage' },
    ];
    return Promise.resolve(new Response(JSON.stringify({ data }), { status }));
  }) as typeof fetch;
  return { calls: () => calls, restore: () => (globalThis.fetch = original) };
}

Deno.test('katalog bir kez okunur, sonra bellekten cevap verir', async () => {
  forgetCatalogue();
  const stub = stubCatalogue();
  try {
    const [a, b] = await Promise.all([
      catalogueReasoning('https://x.invalid/v1', 'k', 'openai/gpt-5-mini'),
      catalogueReasoning('https://x.invalid/v1', 'k', 'openai/gpt-4.1-mini'),
    ]);
    assertEquals(a?.efforts, ['minimal', 'low', 'medium', 'high']);
    assertEquals(b, null);
    // A broken entry costs that model its levels only.
    assertEquals(await catalogueReasoning('https://x.invalid/v1', 'k', 'odd/model'), null);
    // Not listed: unknown, the level goes out as chosen.
    assertEquals(await catalogueReasoning('https://x.invalid/v1', 'k', 'someone/new'), undefined);
    assertEquals(stub.calls(), 1);
  } finally {
    stub.restore();
    forgetCatalogue();
  }
});

Deno.test('okunamayan katalog hiçbir şeyi durdurmaz: bilinmiyor denir', async () => {
  forgetCatalogue();
  const stub = stubCatalogue(500);
  try {
    assertEquals(await catalogueReasoning('https://x.invalid/v1', 'k', 'openai/gpt-5-mini'), undefined);
  } finally {
    stub.restore();
    forgetCatalogue();
  }
});
