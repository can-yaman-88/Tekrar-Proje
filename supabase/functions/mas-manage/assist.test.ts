import { assertEquals } from 'jsr:@std/assert@1';
import { LlmError } from '../_shared/errors.ts';
import type { LlmProvider, StructuredRequest, StructuredResult } from '../_shared/llm/provider.ts';
import { assist, type AssistDeps, assistPrompt, type MasContext } from './assist.ts';

const TODAY = '2026-10-23'; // Cuma

const context = (over: Partial<MasContext> = {}): MasContext => ({
  today: TODAY,
  projects: [{ id: 'p-portfolyo', title: 'Portfolyo sitesi', status: 'active', openTasks: 1 }],
  openTasks: [
    {
      id: 'g-logo',
      title: 'Logo taslağı',
      scheduledDate: TODAY,
      projectId: 'p-portfolyo',
      estimatedMinutes: 90,
      consumesCapacity: true,
    },
    { id: 'g-market', title: 'Market', scheduledDate: null, projectId: null, estimatedMinutes: 20, consumesCapacity: false },
  ],
  radar: [{ id: 'r-1', category: 'needs_reply', subject: 'Proje teslimi', summary: 'Hoca tarih soruyor.' }],
  studyTasks: [
    { id: 't-kafes', title: 'Kafes soruları', dueDate: TODAY, estimatedMinutes: 60, course: 'ME201', topic: 'Kafesler' },
    { id: 't-gauss', title: 'Gauss', dueDate: '2026-10-24', estimatedMinutes: null, course: 'FIZ102', topic: 'Gauss yasası' },
  ],
  exams: [{ id: 'e-fizik', title: 'Vize 1', examDate: '2026-10-24', course: 'FIZ102' }],
  goals: [
    {
      id: 'goal-kasim',
      monthDate: '2026-11-01',
      createdAt: '2026-10-20T09:00:00Z',
      status: 'active',
      title: 'Siteyi yayına al',
      projectId: 'p-portfolyo',
      projectTitle: 'Portfolyo sitesi',
      targetTotalMinutes: 360,
    },
    {
      id: 'goal-ekim',
      monthDate: '2026-10-01',
      createdAt: '2026-10-02T09:00:00Z',
      status: 'active',
      title: 'Okuma listesi',
      projectId: null,
      projectTitle: null,
      targetTotalMinutes: 120,
    },
  ],
  milestones: [
    {
      id: 'ms-kasim-1',
      goalId: 'goal-kasim',
      weekNumber: 1,
      weekStart: '2026-11-01',
      weekEnd: '2026-11-08',
      title: 'Tasarım taslağı',
      allocatedMinutes: 110,
      isExamWeek: false,
      examSummary: null,
      status: 'pending',
      doneMinutes: 0,
      plannedMinutes: 0,
    },
    {
      id: 'ms-ekim-4',
      goalId: 'goal-ekim',
      weekNumber: 4,
      weekStart: '2026-10-19',
      weekEnd: '2026-10-25',
      title: 'İki kitap bitti',
      allocatedMinutes: 40,
      isExamWeek: true,
      examSummary: 'FIZ102 — Vize 1',
      status: 'active',
      doneMinutes: 30,
      plannedMinutes: 45,
    },
  ],
  ...over,
});

function scripted(answer: unknown) {
  const asked: StructuredRequest<unknown>[] = [];
  const provider: LlmProvider = {
    name: 'openrouter',
    generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
      asked.push(request as StructuredRequest<unknown>);
      return Promise.resolve({ data: request.schema.parse(answer), model: 'test/model', outputTokens: 5 });
    },
  };
  return { provider, asked };
}

const deps = (provider: LlmProvider): AssistDeps => ({ llm: () => provider, log: { info: () => undefined, error: () => undefined } });

Deno.test('istem: MAS P/G/E, akademik yük T/S salt-okunur; hiçbir UUID modele gitmez', () => {
  const { prompt, projectByHandle, openTaskByHandle, milestoneByHandle } = assistPrompt(context(), 'bugün siteye 2 saat ayırayım mı?');
  assertEquals(/[0-9a-f]{8}-[0-9a-f]{4}-/.test(prompt), false);
  for (const id of ['p-portfolyo', 'g-logo', 'r-1', 't-kafes', 'e-fizik', 'goal-kasim', 'ms-kasim-1']) assertEquals(prompt.includes(id), false, id);
  // M… and W…: October's goal first, then November's; weeks goal by goal.
  assertEquals(prompt.includes('M1 | Ekim 2026 | projesiz | 30 dk / 2 sa | aktif | Okuma listesi'), true);
  assertEquals(prompt.includes('M2 | Kasım 2026 | P1 | 0 dk / 6 sa | aktif | Siteyi yayına al'), true);
  assertEquals(
    prompt.includes('W1 | M1 | 4/4 | 2026-10-19..2026-10-25 (bu hafta) | 30 dk bitti / 40 dk hedef, görevlerde 45 dk | sınav haftası: FIZ102 — Vize 1 | İki kitap bitti'),
    true,
  );
  assertEquals(prompt.includes('W2 | M2 | 1/4 | 2026-11-01..2026-11-08 | 0 dk bitti / 1 sa 50 dk hedef, görevlerde 0 dk | - | Tasarım taslağı'), true);
  assertEquals(milestoneByHandle.get('W2'), { id: 'ms-kasim-1', title: 'Tasarım taslağı', projectId: 'p-portfolyo', projectTitle: 'Portfolyo sitesi' });
  assertEquals(prompt.includes('STUDY LOAD — READ-ONLY'), true);
  assertEquals(prompt.includes('S1 | yarın Cumartesi | FIZ102 | Vize 1'), true);
  assertEquals(prompt.includes('T1 | bugün Cuma | ~60 dk | ME201 › Kafesler | Kafes soruları'), true);
  assertEquals(prompt.includes('P1 | Portfolyo sitesi | aktif | 1 açık'), true);
  assertEquals(prompt.includes('G1 | bugün Cuma | 90 dk | P1 | çalışma süresinden düşer | Logo taslağı'), true);
  assertEquals(prompt.includes('E1 | yanıt bekliyor | Proje teslimi'), true);
  // Today's line: 60 dk study, 90 dk deep MAS work.
  assertEquals(prompt.includes('0 | bugün Cuma | 60 dk | 90 dk | 0 | -'), true);
  assertEquals(prompt.includes('1 | yarın Cumartesi | 30 dk | 0 dk | 0 | FIZ102'), true);
  assertEquals(projectByHandle.get('P1')?.id, 'p-portfolyo');
  assertEquals(openTaskByHandle.get('G2')?.id, 'g-market');
});

Deno.test('cevap: öneriler kodla temizlenir, akademik görev taşınmaz', async () => {
  const model = scripted({
    reply: 'Yarın Fizik vizen var, bugün yan projeye ağır iş koymayalım.',
    newTasks: [
      { title: 'Renk paleti seç', projectHandle: 'P1', milestoneHandle: null, inDays: 2, minutes: 30, consumesCapacity: null },
      // W2'ye hizmet eden görev: projesi ve derin iş olduğu hedeften gelir.
      { title: 'Ana sayfa taslağı', projectHandle: null, milestoneHandle: 'W2', inDays: 9, minutes: 60, consumesCapacity: null },
    ],
    moves: [
      { taskHandle: 'G1', inDays: 2 },
      { taskHandle: 'T1', inDays: 3 },
    ],
  });
  const result = await assist(context(), 'bugün siteye 2 saat ayırayım mı?', deps(model.provider));
  assertEquals(result.source, 'model');
  assertEquals(result.reply, 'Yarın Fizik vizen var, bugün yan projeye ağır iş koymayalım.');
  assertEquals(result.proposals, [
    {
      kind: 'new_task',
      title: 'Renk paleti seç',
      projectId: 'p-portfolyo',
      projectTitle: 'Portfolyo sitesi',
      scheduledDate: '2026-10-25',
      estimatedMinutes: 30,
      consumesCapacity: true,
      milestoneId: null,
      milestoneTitle: null,
    },
    {
      kind: 'new_task',
      title: 'Ana sayfa taslağı',
      projectId: 'p-portfolyo',
      projectTitle: 'Portfolyo sitesi',
      scheduledDate: '2026-11-01',
      estimatedMinutes: 60,
      consumesCapacity: true,
      milestoneId: 'ms-kasim-1',
      milestoneTitle: 'Tasarım taslağı',
    },
    { kind: 'move_task', taskId: 'g-logo', taskTitle: 'Logo taslağı', scheduledDate: '2026-10-25' },
  ]);
  assertEquals(result.academic, { todayOpenMinutes: 60, examsSoon: [{ title: 'FIZ102 — Vize 1', date: '2026-10-24' }] });
  assertEquals(model.asked[0]!.schemaName, 'mas_assist');
});

Deno.test('model düşerse öğrenci bekletilmez: açıklama ve boş öneri', async () => {
  const failing: LlmProvider = { name: 'openrouter', generateStructured: () => Promise.reject(new LlmError('unavailable', 'x')) };
  const result = await assist(context(), 'merhaba', deps(failing));
  assertEquals(result.source, 'unavailable');
  assertEquals(result.proposals, []);
  assertEquals(result.academic.todayOpenMinutes, 60);
});
