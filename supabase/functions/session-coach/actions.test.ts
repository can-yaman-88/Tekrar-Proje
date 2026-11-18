import { assertEquals } from 'jsr:@std/assert@1';
import { LlmError } from '../_shared/errors.ts';
import type { LlmProvider, StructuredRequest, StructuredResult } from '../_shared/llm/provider.ts';
import { briefing, type CoachDeps, label, question } from './actions.ts';
import { context, MISTAKE_A } from './fixtures.ts';

/** A model that answers from a script, and remembers what it was asked. */
function scripted(answer: (request: StructuredRequest<unknown>) => unknown) {
  const asked: StructuredRequest<unknown>[] = [];
  const provider: LlmProvider = {
    name: 'openrouter',
    generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
      asked.push(request as StructuredRequest<unknown>);
      const raw = answer(request as StructuredRequest<unknown>);
      return Promise.resolve({ data: request.schema.parse(raw), model: 'test/model', outputTokens: 10 });
    },
  };
  return { provider, asked };
}

const deps = (provider: LlmProvider, allowed = true): CoachDeps & { calls: number } => {
  const state = { calls: 0 };
  return {
    llm: () => provider,
    allow: () => {
      state.calls += 1;
      return Promise.resolve(allowed);
    },
    log: { info: () => undefined, error: () => undefined },
    get calls() {
      return state.calls;
    },
  };
};

const failing: LlmProvider = {
  name: 'openrouter',
  generateStructured: () => Promise.reject(new LlmError('unavailable', 'model took too long')),
};

Deno.test('briefing: a topic without history asks no model and spends no allowance', async () => {
  const model = scripted(() => ({ note: 'x', mistakeIds: [] }));
  const d = deps(model.provider);
  const result = await briefing(context({ mistakes: [], reviews: [], overruns: 0, notes: [] }), d);
  assertEquals(result.reason, 'no_history');
  assertEquals(result.note, null);
  assertEquals(model.asked.length, 0);
  assertEquals(d.calls, 0);
});

Deno.test('briefing: two sentences at most, about the entries it names', async () => {
  const model = scripted(() => ({
    note: 'Verimde sıcaklıkları önce Kelvin\'e çevir (H1). İzotermal adımda işaretleri satır satır kontrol et. Ve bol su iç.',
    mistakeIds: ['H1'],
  }));
  const result = await briefing(context(), deps(model.provider));
  assertEquals(result.reason, 'ok');
  assertEquals(result.note, 'Verimde sıcaklıkları önce Kelvin\'e çevir. İzotermal adımda işaretleri satır satır kontrol et.');
  assertEquals(result.focusMistakeIds, [MISTAKE_A]);
  assertEquals(result.history, { openMistakes: 2, weakReviews: 1, overruns: 1, notes: 0 });
  assertEquals(model.asked[0]?.schemaName, 'coach_briefing');
});

Deno.test('briefing: a refused allowance or a failing model is silent — no note, no error', async () => {
  const limited = await briefing(context(), deps(scripted(() => ({ note: 'x', mistakeIds: [] })).provider, false));
  assertEquals([limited.reason, limited.note], ['unavailable', null]);
  const broken = await briefing(context(), deps(failing));
  assertEquals([broken.reason, broken.note], ['unavailable', null]);
});

Deno.test('question: the model asks, the chips come from the step; a bad answer falls back to the template', async () => {
  const good = scripted(() => ({
    question: 'Seni yavaşlatan Carnot veriminde sıcaklık dönüşümü müydü, yoksa adımları sıraya koymak mı? Bir cümleyle yaz:',
    chips: ['careless', 'distraction', 'concept'],
  }));
  const asked = await question(context(), { trigger: 'overrun', estimateMinutes: 30, actualMinutes: 52 }, deps(good.provider));
  assertEquals(asked.source, 'model');
  assertEquals(asked.chips, ['careless', 'concept', 'procedure', 'unfamiliar', 'distraction', 'estimate']);
  // The model never sees the mistake book here: it must not lead the answer.
  assertEquals(good.asked[0]?.user.includes('Kelvin'), false);

  const statement = scripted(() => ({ question: 'Kelvin hatası yaptın.', chips: [] }));
  const fallback = await question(context(), { trigger: 'unfinished', estimateMinutes: 30, actualMinutes: 20 }, deps(statement.provider));
  assertEquals(fallback.source, 'template');
  assertEquals(fallback.question.startsWith('Bıraktığın yerde seni durduran şey işlem/formül adımı mıydı'), true);

  const offline = await question(context(), { trigger: 'both', estimateMinutes: 30, actualMinutes: 55 }, deps(failing));
  assertEquals(offline.source, 'template');
});

Deno.test('label: a clean 2–4 word label, or nothing', async () => {
  const input = { topic: 'Carnot çevrimi', course: 'TERM201', cause: 'procedure' as const, body: 'Verimde Kelvin yerine Celsius aldım' };
  assertEquals(await label(input, deps(scripted(() => ({ label: '"Carnot verim birimi."' })).provider)), 'Carnot verim birimi');
  assertEquals(await label(input, deps(scripted(() => ({ label: 'Sıcaklık' })).provider)), null);
  assertEquals(await label(input, deps(failing)), null);
  assertEquals(await label(input, deps(scripted(() => ({ label: 'Birim dönüşümü' })).provider, false)), null);
});
