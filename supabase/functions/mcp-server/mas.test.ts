import { assert, assertEquals } from 'jsr:@std/assert@1';
import { codePrefix, idRange, masCode, pickByCode } from './mas/codes.ts';
import { dayFrom } from './mas/common.ts';
import { goalLines, routineLine, taskLine } from './mas/describe.ts';
import { MAS_TOOLS } from './mas/index.ts';
import type { MasGoalRow, MasTaskRow } from './mas/store.ts';
import { editSteps } from './mas/write.ts';
import { listedTool, toolByName, TOOLS } from './tools.ts';

const ID = '1a2b3c4d-5e6f-4a0b-8c9d-0e1f2a3b4c5d';

Deno.test('MAS rows are named by a kind and the start of their id, in every conversation', () => {
  assertEquals(masCode('task', ID), 'MG1a2b3c4d');
  assertEquals(codePrefix('[mg1A2B3C4D]', 'task'), '1a2b3c4d');
  assertEquals(codePrefix('MG1a2b3c4d', 'project'), null);
  assertEquals(codePrefix('T12', 'task'), null);
  assertEquals(idRange('1a2b3c4d'), ['1a2b3c4d-0000-0000-0000-000000000000', '1a2b3c4d-ffff-ffff-ffff-ffffffffffff']);
  assertEquals(pickByCode('MP1a2b3c4d', 'project', [ID, '9a2b3c4d-0000-4000-8000-000000000000']), ID);
  // Two rows sharing the start: the code names neither.
  assertEquals(pickByCode('MP1a2b3c4d', 'project', [ID, '1a2b3c4d-0000-4000-8000-000000000000']), null);
});

const task = (over: Partial<MasTaskRow> = {}): MasTaskRow => ({
  id: ID,
  projectId: null,
  pageId: null,
  milestoneId: null,
  routineId: null,
  title: 'Market',
  note: null,
  scheduledDate: '2026-11-21',
  startTime: '18:30',
  dueDate: null,
  estimatedMinutes: 45,
  consumesCapacity: false,
  priority: 2,
  checklist: [
    { id: 'a', text: 'Süt', done: true },
    { id: 'b', text: 'Ekmek', done: false },
  ],
  status: 'todo',
  completedAt: null,
  sourceKind: 'manual',
  createdAt: '2026-11-20T08:00:00Z',
  ...over,
});

Deno.test('a task reads as one line with its day, time, priority, steps and place', () => {
  const line = taskLine(task(), '2026-11-20', { projects: new Map() });
  assertEquals(line, '- [MG1a2b3c4d] 2026-11-21 Cumartesi (daysAhead 1) · 18:30–19:15 · !! Market · 45 dk · günlük iş · adımlar 1/2 · açık');
  const projectId = '7f000000-0000-4000-8000-000000000001';
  const deep = taskLine(task({ projectId, consumesCapacity: true, startTime: null, priority: 0, checklist: [], status: 'done' }), '2026-11-20', {
    projects: new Map([[projectId, 'Portfolyo']]),
  }, { showDay: false });
  assertEquals(deep, '- [MG1a2b3c4d] Market · 45 dk · MP7f000000 Portfolyo · ⚡ çalışma süresinden düşer · bitti');
});

Deno.test('a routine and a goal read with their codes', () => {
  const routine = routineLine(
    { id: ID, projectId: null, title: 'Koşu', note: null, weekdays: [1, 3, 5], startTime: '07:30', estimatedMinutes: 45, consumesCapacity: false, priority: 0, checklist: [], startsOn: '2026-11-20', endsOn: null, active: true },
    { projects: new Map() },
  );
  assertEquals(routine, '- [MR1a2b3c4d] Koşu · Pzt · Çar · Cum · 07:30 · 45 dk · 2026-11-20 başlar');
  const goal: MasGoalRow = {
    id: ID,
    projectId: 'p',
    monthDate: '2026-11-01',
    title: 'Siteyi yayına al',
    description: null,
    targetTotalMinutes: 360,
    status: 'active',
    strategyNote: null,
    milestones: [
      { id: '2b000000-0000-4000-8000-000000000001', goalId: ID, weekNumber: 3, weekStart: '2026-11-16', weekEnd: '2026-11-22', title: 'Ana sayfa', focusNote: null, weightPercent: 30, allocatedMinutes: 120, isExamWeek: false, examSummary: null, status: 'active' },
    ],
  };
  const lines = goalLines(goal, [task({ milestoneId: '2b000000-0000-4000-8000-000000000001', status: 'done', estimatedMinutes: 60 })], '2026-11-20');
  assertEquals(lines[0], '- [MA1a2b3c4d] 2026-11 · Siteyi yayına al · hedef 6 sa · active');
  assert(lines[1]!.includes('[MH2b000000] 3. hafta') && lines[1]!.includes('biten 1 sa') && lines[1]!.endsWith('← bu hafta'));
});

Deno.test('the MAS cockpit is open to an outside AI: every tool listed, writes refused with writing off', () => {
  const names = MAS_TOOLS.map((def) => def.name);
  assertEquals(names, [
    'mas_get_state',
    'mas_get_day',
    'mas_list_tasks',
    'mas_read_project',
    'mas_list_radar',
    'mas_change_tasks',
    'mas_manage_projects',
    'mas_manage_pages',
    'mas_manage_links',
    'mas_plan_goals',
    'mas_manage_routines',
    'mas_day',
    'mas_timer',
    'mas_manage_radar',
    'mas_project_notes',
  ]);
  for (const name of names) {
    const def = toolByName(name);
    assert(def, name);
    assert(TOOLS.includes(def), name);
    assertEquals(listedTool(def).inputSchema.type, 'object', name);
    const plan = def.plan({} as never, {} as never) as { light?: boolean };
    // No study snapshot is loaded for a MAS call.
    assertEquals(plan.light, true, name);
  }
  for (const name of ['mas_get_state', 'mas_get_day', 'mas_list_tasks', 'mas_read_project', 'mas_list_radar']) {
    assertEquals(toolByName(name)!.writes, false, name);
    assertEquals(toolByName(name)!.annotations.readOnlyHint, true, name);
  }
  for (const name of names.slice(5)) assertEquals(toolByName(name)!.writes, true, name);
  for (const name of ['mas_change_tasks', 'mas_manage_projects', 'mas_manage_pages', 'mas_manage_links', 'mas_plan_goals', 'mas_manage_routines']) {
    assertEquals(toolByName(name)!.annotations.destructiveHint, true, name);
  }
});

Deno.test('task changes take a day, a time, priority and steps', () => {
  const input = toolByName('mas_change_tasks')!.input;
  assert(input.safeParse({ create: [{ title: 'Market', daysAhead: 1, time: '18:30', minutes: 45, priority: 2, steps: ['Süt'] }] }).success);
  assert(input.safeParse({ update: [{ task: 'MG1a2b3c4d', time: 'none', pool: true, tickSteps: ['a'] }], complete: ['MG1a2b3c4d'] }).success);
  assertEquals(input.safeParse({ create: [{ title: 'x', time: '25:00' }] }).success, false);
  assertEquals(input.safeParse({ create: [{ title: 'x', priority: 4 }] }).success, false);
  assert(toolByName('mas_manage_routines')!.input.safeParse({ create: [{ title: 'Koşu', days: 'pzt çar cum', time: '07:30', minutes: 45 }] }).success);
  assert(toolByName('mas_plan_goals')!.input.safeParse({ plan: { project: 'MP1a2b3c4d', title: 'Yayın', targetMinutes: 360, month: '2026-12' } }).success);
  assert(toolByName('mas_day')!.input.safeParse({ daysAhead: 0, intention: 'Raporu bitir', close: { toPool: false } }).success);
});

Deno.test('a checklist is edited by step id or by its words', () => {
  const steps = editSteps(task(), { tick: ['Ekmek'], untick: ['a'], add: ['Peynir'], remove: [] });
  assertEquals(steps.map((step) => [step.text, step.done]), [
    ['Süt', false],
    ['Ekmek', true],
    ['Peynir', false],
  ]);
  assertEquals(editSteps(task(), { remove: ['süt'] }).map((step) => step.text), ['Ekmek']);
});

Deno.test('a day is named by its date or by daysAhead', () => {
  assertEquals(dayFrom('2026-11-20', { daysAhead: 2 }), '2026-11-22');
  assertEquals(dayFrom('2026-11-20', { date: '2026-12-01', daysAhead: 2 }), '2026-12-01');
  assertEquals(dayFrom('2026-11-20', {}), null);
});
