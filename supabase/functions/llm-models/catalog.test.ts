import { assertEquals } from 'jsr:@std/assert@1';
import type { Env } from '../_shared/env.ts';
import { listModels } from './catalog.ts';

const env = { LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'test' } as Env;

/** A catalogue of `capable` models that return JSON and `other` that cannot. */
function stubCatalogue(capable: number, other: number): () => void {
  const original = globalThis.fetch;
  const data = [
    ...Array.from({ length: capable }, (_, i) => ({
      id: `vendor/model-${String(i).padStart(3, '0')}`,
      name: `Model ${String(i).padStart(3, '0')}`,
      supported_parameters: i % 2 === 0 ? ['structured_outputs'] : ['response_format'],
      pricing: { prompt: i < 10 ? '0' : '0.000001' },
    })),
    ...Array.from({ length: other }, (_, i) => ({
      id: `vendor/plain-${i}`,
      name: `Plain ${i}`,
      supported_parameters: ['temperature'],
      pricing: { prompt: '0.000001' },
    })),
  ];
  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({ data })))) as typeof fetch;
  return () => (globalThis.fetch = original);
}

Deno.test('liste 120 ile kesilmez: yapılandırılmış çıktı verebilen bütün modeller gelir', async () => {
  const restore = stubCatalogue(300, 40);
  try {
    const models = await listModels(env);
    assertEquals(models.length, 300);
    assertEquals(models.some((model) => model.id.startsWith('vendor/plain-')), false);
    // Ücretsizler başta.
    assertEquals(models.slice(0, 10).every((model) => model.isFree), true);
  } finally {
    restore();
  }
});

Deno.test('kullanılan model katalogda olmasa da listede görünür', async () => {
  const restore = stubCatalogue(5, 0);
  try {
    const models = await listModels(env, null, 'someone/retired-model');
    assertEquals(models[0]?.id, 'someone/retired-model');
    assertEquals(models.length, 6);
  } finally {
    restore();
  }
});

Deno.test('katalogdaki düşünme bilgisi kaydırıcının seçeneklerine çevrilir', async () => {
  const { reasoningFromCatalogue } = await import('./catalog.ts');
  // Not a thinker.
  assertEquals(reasoningFromCatalogue(undefined), null);
  // gpt-5-mini: always thinks, four levels, no "none".
  assertEquals(
    reasoningFromCatalogue({ mandatory: true, supported_efforts: ['high', 'medium', 'low', 'minimal'], default_effort: 'medium' }),
    { mode: 'levels', efforts: ['minimal', 'low', 'medium', 'high'], defaultEffort: 'medium' },
  );
  // Can be turned off: "none" leads the scale even when the catalogue leaves it out.
  assertEquals(
    reasoningFromCatalogue({ mandatory: false, supported_efforts: ['max', 'high', 'low'], default_effort: 'high', default_enabled: true }),
    { mode: 'levels', efforts: ['none', 'low', 'high', 'max'], defaultEffort: 'high' },
  );
  // Off by default: the slider rests on "none".
  assertEquals(
    reasoningFromCatalogue({ mandatory: false, supported_efforts: ['high', 'medium', 'none'], default_effort: 'medium', default_enabled: false })
      ?.defaultEffort,
    'none',
  );
  // On/off only (Claude, Gemini 2.5 Flash through OpenRouter).
  assertEquals(reasoningFromCatalogue({ mandatory: false }), { mode: 'toggle', efforts: ['none', 'medium'], defaultEffort: 'medium' });
  assertEquals(reasoningFromCatalogue({ mandatory: false, default_enabled: false })?.defaultEffort, 'none');
  // Always thinks, nothing to choose.
  assertEquals(reasoningFromCatalogue({ mandatory: true }), { mode: 'fixed', efforts: [], defaultEffort: null });
  assertEquals(reasoningFromCatalogue({ mandatory: true, supported_efforts: ['high'], default_effort: 'high' })?.mode, 'fixed');
  // A thinking budget: OpenRouter turns low/medium/high into a share of it.
  assertEquals(reasoningFromCatalogue({ mandatory: false, supports_max_tokens: true })?.efforts, ['none', 'low', 'medium', 'high']);
  // null = every level the gateway takes.
  assertEquals(reasoningFromCatalogue({ mandatory: true, supported_efforts: null })?.efforts, ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
});
