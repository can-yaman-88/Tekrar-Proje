// "Haftayı planla" for a student without an AI key, against a live stack: the
// week is shown, applied and taken back, with no model anywhere to answer.
// Skipped automatically unless TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY are set.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { IT_ANON_KEY, IT_ENABLED, IT_URL, withTestUser } from './harness.ts';

interface Plan {
  runId: string | null;
  status: string;
  tasks: { title: string; dueDate: string; topicTitle: string }[];
  notes: string[];
}

Deno.test({
  name: 'anahtarsız hesap tek düğmeyle haftalık plan alıyor',
  ignore: !IT_ENABLED,
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await withTestUser(async (f) => {
      const call = async (body: Record<string, unknown>) => {
        const response = await fetch(`${IT_URL}/functions/v1/generate-weekly-plan`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${f.token}`, apikey: IT_ANON_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const text = await response.text();
        assert(response.ok, `generate-weekly-plan ${response.status}: ${text}`);
        return JSON.parse(text);
      };
      // Next week, so the test does not depend on which day it runs.
      const monday = new Date(`${f.today}T00:00:00Z`);
      monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) + 7);
      const weekStart = monday.toISOString().slice(0, 10);
      const preview = (): Promise<Plan> => call({ action: 'preview', phrase: false, today: f.today, weekStart, mode: 'replace' });

      const empty = await preview();
      assertEquals([empty.status, empty.runId], ['empty', null]);
      assert(empty.notes[0]?.includes('konu yok'), empty.notes.join(' '));

      // Set up by hand, as the site does: one course with topics, one without.
      const own = { user_id: f.userId };
      const statics = await f.user.from('courses').insert({ ...own, name: 'Statik' }).select('id').single();
      const history = await f.user.from('courses').insert({ ...own, name: 'Tarih' }).select('id').single();
      assert(statics.data && history.data, 'dersler eklenemedi');
      const topics = await f.user.rpc('apply_topic_course_batch', {
        p_kind: 'manage_topics',
        p_label: '2 konu eklendi',
        p_ops: { create: [{ course_id: statics.data.id, title: 'Vektörler', week_number: 1 }, { course_id: statics.data.id, title: 'Denge', week_number: 2 }] },
      });
      assertEquals(topics.error, null);
      const general = await f.user.rpc('set_course_general_study', { p_course_id: history.data.id, p_on: true });
      assertEquals(general.error, null);

      const plan = await preview();
      assertEquals(plan.status, 'preview');
      assert(plan.runId, 'önizleme kaydedilmedi');
      assert(plan.tasks.some((task) => task.topicTitle === 'Vektörler'), JSON.stringify(plan.tasks));
      assertEquals(plan.tasks.filter((task) => task.topicTitle === 'Tarih').length, 1);
      const count = async () => (await f.user.from('tasks').select('id')).data?.length ?? -1;
      assertEquals(await count(), 0, 'önizleme görev yazmamalı');

      await call({ action: 'apply', runId: plan.runId });
      assert((await count()) >= plan.tasks.length);

      // Planned again: the same week, not a second copy of it.
      const again = await preview();
      assertEquals(again.tasks.filter((task) => task.topicTitle === 'Tarih').length, 1);

      const undone = await f.user.rpc('revert_weekly_plan_run', { p_run_id: plan.runId });
      assertEquals(undone.error, null);
      assertEquals(await count(), 0, 'geri alınan plan görev bırakmamalı');
    });
  },
});
