// A preview keeps its tasks, so the parts are asked about again when it is applied.
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { HttpError } from '../_shared/errors.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { WeeklyPlanRepository } from './repository.ts';

function repository(hidden: string[], planned: string[]) {
  const rpcs: string[] = [];
  const from = (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const step of ['select', 'eq', 'maybeSingle']) builder[step] = () => builder;
    const data = table === 'profiles' ? { hidden_modules: hidden, study_style: 'standard' } : { plan: planned.map((type) => ({ type })) };
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve);
    return builder;
  };
  const rpc = (name: string) => {
    rpcs.push(name);
    return Promise.resolve({ data: { deleted: 0, inserted: planned.length }, error: null });
  };
  return { repo: new WeeklyPlanRepository({ from, rpc } as unknown as TypedClient, 'u1'), rpcs };
}

Deno.test('tekrarlar kapatıldıktan sonra eski önizleme uygulanıp tekrar görevi yazmaz', async () => {
  const closed = repository(['spaced_review'], ['concept_note', 'spaced_review']);
  const error = await assertRejects(() => closed.repo.applyRun('r1'), HttpError);
  assertEquals(error.message.includes('yeniden önizle'), true);
  assertEquals(closed.rpcs, []);

  for (const [hidden, planned] of [[['spaced_review'], ['concept_note']], [[], ['concept_note', 'spaced_review']]] as [string[], string[]][]) {
    const open = repository(hidden, planned);
    assertEquals((await open.repo.applyRun('r1')).inserted, planned.length);
    assertEquals(open.rpcs, ['apply_weekly_plan_run']);
  }
});
