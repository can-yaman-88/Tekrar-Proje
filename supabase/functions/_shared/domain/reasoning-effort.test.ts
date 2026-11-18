import { assertEquals } from 'jsr:@std/assert@1';
import { effortFor, type ModelReasoning, nearestEffort, restingEffort, sortEfforts } from './reasoning-effort.ts';

const levels = (efforts: ModelReasoning['efforts'], defaultEffort: ModelReasoning['defaultEffort'] = null): ModelReasoning => ({
  mode: 'levels',
  efforts,
  defaultEffort,
});

Deno.test('seviyeler bilinen sırayla, birer kez', () => {
  assertEquals(sortEfforts(['max', 'low', 'turbo', 'high', 'low', 'none']), ['none', 'low', 'high', 'max']);
});

Deno.test('olmayan seviye en yakınına taşınır; eşitlikte düşük olan', () => {
  const gpt5mini = ['minimal', 'low', 'medium', 'high'] as const;
  assertEquals(nearestEffort('max', gpt5mini), 'high');
  assertEquals(nearestEffort('xhigh', gpt5mini), 'high');
  // medium is between low and high: low wins the tie.
  assertEquals(nearestEffort('medium', ['low', 'high']), 'low');
  assertEquals(nearestEffort('high', gpt5mini), 'high');
});

Deno.test('"kapalı" yalnızca kapalı istenince seçilir', () => {
  assertEquals(nearestEffort('minimal', ['none', 'high']), 'high');
  assertEquals(nearestEffort('none', ['low', 'high']), 'low');
  assertEquals(nearestEffort('none', ['none', 'high']), 'none');
  assertEquals(nearestEffort('low', []), null);
});

Deno.test('modele giden seviye: seçim yoksa hiçbir şey; düşünmeyen ya da hep düşünen modele hiçbir şey', () => {
  assertEquals(effortFor(null, levels(['low', 'high'])), null);
  assertEquals(effortFor('high', null), null);
  assertEquals(effortFor('high', { mode: 'fixed', efforts: [], defaultEffort: null }), null);
  // The catalogue does not know the model: the provider judges.
  assertEquals(effortFor('max', undefined), 'max');
});

Deno.test('aç/kapa modelinde her düşünme seviyesi "açık" olur', () => {
  const toggle: ModelReasoning = { mode: 'toggle', efforts: ['none', 'medium'], defaultEffort: 'medium' };
  assertEquals(effortFor('max', toggle), 'medium');
  assertEquals(effortFor('none', toggle), 'none');
});

Deno.test('kaydırıcı, seçim yokken modelin kendi varsayılanında durur', () => {
  assertEquals(restingEffort(levels(['low', 'medium', 'high'], 'high')), 'high');
  assertEquals(restingEffort(levels(['low', 'medium', 'high'])), 'medium');
  assertEquals(restingEffort(levels(['low', 'high', 'max'])), 'high');
  assertEquals(restingEffort({ mode: 'toggle', efforts: ['none', 'medium'], defaultEffort: 'none' }), 'none');
  assertEquals(restingEffort({ mode: 'fixed', efforts: [], defaultEffort: null }), null);
});
