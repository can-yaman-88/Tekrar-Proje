// "Haftayı planla" for a student without an AI key, against a live stack: the
// week is shown, applied and taken back, with no model anywhere to answer.
// Skipped automatically unless TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY are set.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import scenario from '../../../../scripts/deneme-sitesi/senaryo.json' with { type: 'json' };
import { IT_ANON_KEY, IT_ENABLED, IT_URL, type TypedClient, withTestUser } from './harness.ts';

interface Plan {
  runId: string | null;
  status: string;
  tasks: { title: string; dueDate: string; topicTitle: string; estimatedMinutes: number | null }[];
  notes: string[];
}

async function weeklyPlan(token: string, body: Record<string, unknown>) {
  const response = await fetch(`${IT_URL}/functions/v1/generate-weekly-plan`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, apikey: IT_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  assert(response.ok, `generate-weekly-plan ${response.status}: ${text}`);
  return JSON.parse(text);
}

const dayAfter = (date: string, days: number): string => {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
};
const mondayOf = (date: string): string => dayAfter(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

Deno.test({
  name: 'anahtarsız hesap tek düğmeyle haftalık plan alıyor',
  ignore: !IT_ENABLED,
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await withTestUser(async (f) => {
      const call = (body: Record<string, unknown>) => weeklyPlan(f.token, body);
      // Next week, so the test does not depend on which day it runs.
      const weekStart = dayAfter(mondayOf(f.today), 7);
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
      // In the study style a new account starts with: study, then ten questions.
      assertEquals(
        plan.tasks.filter((task) => task.topicTitle === 'Vektörler').map((task) => task.title).sort(),
        ['Vektörler — 10 soru çöz', 'Vektörler — konuyu çalış'],
      );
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
    }, { freshAccount: true });
  },
});

/** The made-up student of the friends' trial, written as the first run writes it (/hos-geldin). */
async function firstRun(user: TypedClient, userId: string, today: string) {
  const termStart = dayAfter(mondayOf(today), -7 * (scenario.hafta - 1));
  for (const course of scenario.dersler) {
    const { data } = await user.from('courses').insert({ user_id: userId, name: course.ad, term_start_date: termStart }).select('id').single();
    assert(data, `${course.ad} eklenemedi`);
    if (course.konular) {
      const topics = course.konular
        .map((line) => /^(?:Hafta (\d+): |(\d+)\. hafta\t)(.+)$/.exec(line))
        .flatMap((found) => (found && found[3] !== 'Ara sınav' ? [{ course_id: data.id, title: found[3], week_number: Number(found[1] ?? found[2]) }] : []));
      const added = await user.rpc('apply_topic_course_batch', { p_kind: 'manage_topics', p_label: 'Konular eklendi', p_ops: { create: topics } });
      assertEquals(added.error, null);
    } else {
      assertEquals((await user.rpc('set_course_general_study', { p_course_id: data.id, p_on: true })).error, null);
    }
    if (course.sinav) {
      const exam = await user.from('exams').insert({
        user_id: userId,
        course_id: data.id,
        kind: course.sinav.tur === 'Quiz' ? 'quiz' : 'midterm',
        title: course.sinav.ad,
        exam_date: dayAfter(today, course.sinav.gunSonra),
      });
      assertEquals(exam.error, null);
    }
  }
  const minutes = scenario.vakit.haftaIci;
  const time = await user.from('profiles').update({
    capacity_overrides: { 1: minutes, 2: minutes, 3: minutes, 4: minutes, 5: minutes, 6: scenario.vakit.cumartesi },
    blocked_weekdays: [7],
    setup_guide: { closedAt: null, welcomedAt: new Date().toISOString() },
  }).eq('id', userId);
  assertEquals(time.error, null);
}

Deno.test({
  name: 'ilk kurulumu bitiren öğrenci dolu bir hafta görüyor',
  ignore: !IT_ENABLED,
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await withTestUser(async (f) => {
      await firstRun(f.user, f.userId, f.today);
      const weekStart = dayAfter(mondayOf(f.today), 7);
      const plan: Plan = await weeklyPlan(f.token, { action: 'preview', phrase: false, today: f.today, weekStart, mode: 'replace' });
      const days = new Map<string, number>();
      for (const task of plan.tasks) days.set(task.dueDate, (days.get(task.dueDate) ?? 0) + (task.estimatedMinutes ?? 0));
      console.log(plan.tasks.map((task) => `${task.dueDate} ${task.estimatedMinutes} dk ${task.title}`).join('\n'));
      // The planner keeps the day of a midterm free. The made-up one is 12 days away: next Saturday when today is a Monday.
      const examDays = scenario.dersler.flatMap((course) => (course.sinav && course.sinav.tur !== 'Quiz' ? [dayAfter(f.today, course.sinav.gunSonra)] : []));
      const openDays = Array.from({ length: 6 }, (_, index) => dayAfter(weekStart, index)).filter((day) => !examDays.includes(day));
      assertEquals([...days.keys()].sort(), openDays, 'pazartesiden cumartesiye her gün iş var, pazar ve vize günü boş');
      for (const [day, total] of days) {
        const room = day === dayAfter(weekStart, 5) ? scenario.vakit.cumartesi : scenario.vakit.haftaIci;
        assert(total <= room, `${day}: ${total} dk, vakit ${room} dk`);
      }
      // Next week is week 6: nothing from the weeks after it.
      const later = ['Dosya işlemleri', 'Nesneler', 'Sürtünme', 'Ağırlık merkezi', 'Atalet momenti'];
      assertEquals(plan.tasks.filter((task) => later.includes(task.topicTitle)).map((task) => task.title), []);
      assert(plan.tasks.some((task) => task.topicTitle === 'Tarih'), 'konusuz ders de planda olmalı');
      await weeklyPlan(f.token, { action: 'apply', runId: plan.runId });
      const facts = await f.user.rpc('setup_progress');
      assertEquals([(facts.data as Record<string, boolean>).plan, (facts.data as Record<string, boolean>).topics], [true, true]);
    }, { freshAccount: true });
  },
});
