import type { Task } from '@entities/task';
import { describe, expect, it } from 'vitest';
import {
  boardTasksOf,
  buildSections,
  buildWorkload,
  countGroups,
  freeTodayMinutes,
  groupsResolver,
  measuredByTask,
  pressureMessage,
  withTheirSteps,
} from './board';

// 2026-09-23 is a Wednesday.
const TODAY = '2026-09-23';

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  type: 'problem_set',
  title: `Görev ${id}`,
  instructions: null,
  targetCount: 10,
  completedCount: 0,
  correctCount: null,
  estimatedMinutes: 60,
  dueDate: TODAY,
  startsOn: null,
  dayAllocations: null,
  parentTaskId: null,
  status: 'pending',
  confidenceLevel: null,
  source: 'manual',
  isPriority: false,
  pinned: false,
  completedAt: null,
  topic: { id: `top-${id}`, title: 'Konu' },
  course: { id: 'c1', name: 'Statik', code: 'ME 201', colorHex: null },
  attachmentCount: 0,
  planReason: null,
  ...over,
});

const everyDay = (minutes: number) => ({ 1: minutes, 2: minutes, 3: minutes, 4: minutes, 5: minutes, 6: minutes, 7: minutes });

describe('pano bölümleri', () => {
  it('geciken, bugün ve bitenleri ayırır; boş bölüm göstermez', () => {
    const { sections } = buildSections(
      [task('geciken', { dueDate: '2026-09-20' }), task('bugun'), task('biten', { status: 'completed' })],
      TODAY,
      new Map(),
    );
    expect(sections.map((s) => s.key)).toEqual(['overdue', 'today', 'done']);
    expect(buildSections([task('bugun')], TODAY, new Map()).sections.map((s) => s.key)).toEqual(['today']);
  });

  it('ilerleme yalnızca bugünün görevlerini sayar', () => {
    const { done, total, overdue } = buildSections(
      [task('dun', { dueDate: '2026-09-22' }), task('b1', { status: 'completed' }), task('b2')],
      TODAY,
      new Map(),
    );
    expect({ done, total, overdue }).toEqual({ done: 1, total: 2, overdue: 1 });
  });

  it('acil işaretli görev gecikenlerin bile üstüne çıkar', () => {
    const { sections } = buildSections(
      [task('cok-gec', { dueDate: '2026-09-10' }), task('acil', { dueDate: '2026-09-22', isPriority: true })],
      TODAY,
      new Map(),
    );
    expect(sections[0]?.data.map((card) => card.id)).toEqual(['acil', 'cok-gec']);
  });

  it('sınavı yaklaşan dersin görevi öne çıkar', () => {
    const near = task('yakin', { course: { id: 'yakin-ders', name: 'Fizik', code: 'PHYS', colorHex: null } });
    const { sections } = buildSections([task('uzak'), near], TODAY, new Map([['yakin-ders', 1]]));
    expect(sections[0]?.data.map((card) => card.id)).toEqual(['yakin', 'uzak']);
  });

  it('alt adımlar ayrı kart olmaz, ana görevin içinde görünür', () => {
    const parent = task('p', { source: 'homework' });
    const steps = [task('s1', { parentTaskId: 'p', status: 'completed' }), task('s2', { parentTaskId: 'p' })];
    const { sections } = buildSections([parent, ...steps], TODAY, new Map());
    const cards = sections.flatMap((section) => section.data);
    expect(cards.map((card) => card.id)).toEqual(['p']);
    expect(cards[0]?.subtaskProgress).toBe('1/2');
  });
});

describe('ödev payı ve panoya girme', () => {
  const homework = task('odev', {
    source: 'homework',
    dueDate: '2026-09-26',
    targetCount: 10,
    estimatedMinutes: 120,
  });

  it('ödevi teslimden önceki boş günlere böler ve bugünün payını verir', () => {
    const { shares, pressureMessage: message } = buildWorkload({
      today: TODAY,
      horizonEnd: '2026-09-30',
      board: [homework],
      scheduled: [],
      measuredMinutes: new Map(),
      capacityByWeekday: everyDay(60),
    });
    const share = shares.get('odev');
    expect(share?.minutes).toBeGreaterThan(0);
    expect(share?.count).toBeGreaterThan(0);
    expect(message).toBeNull();
  });

  it('kapasite yetmiyorsa açığı tek cümleyle söyler', () => {
    const { pressureMessage: message } = buildWorkload({
      today: TODAY,
      horizonEnd: '2026-09-30',
      board: [{ ...homework, estimatedMinutes: 600 }],
      scheduled: [],
      measuredMinutes: new Map(),
      capacityByWeekday: everyDay(30),
    });
    expect(message).toMatch(/^26 Eyl teslimli "Görev odev" için 10 sa iş var; o güne kadar boş kapasiten 2 sa\. 8 sa açık\.$/);
  });

  it('bugün payı olmayan ödev panoda görünmez', () => {
    const later = task('sonra', { source: 'homework', dueDate: '2026-09-29' });
    expect(boardTasksOf([later, task('bugun')], TODAY, new Map()).map((t) => t.id)).toEqual(['bugun']);
    expect(
      boardTasksOf([later], TODAY, new Map([['sonra', { minutes: 20, count: 4 }]])).map((t) => t.id),
    ).toEqual(['sonra']);
  });

  it('adımlı ödev, bir adımının payı varsa panoda kalır', () => {
    const parent = task('p', { source: 'homework', dueDate: '2026-09-27' });
    const step = task('s', { source: 'homework', dueDate: '2026-09-27', parentTaskId: 'p' });
    expect(boardTasksOf([parent, step], TODAY, new Map()).map((t) => t.id)).toEqual([]);
    expect(boardTasksOf([parent, step], TODAY, new Map([['s', { minutes: 15, count: null }]])).map((t) => t.id)).toEqual([
      'p',
    ]);
  });

  it('ölçülen süreyi görev başına toplar', () => {
    expect(
      measuredByTask([
        { taskId: 'a', minutes: 20 },
        { taskId: 'a', minutes: 15 },
        { taskId: 'b', minutes: null },
      ]),
    ).toEqual(new Map([['a', 35]]));
  });

  it('en sıkışık teslimi öne koyar ve kalanları sayar', () => {
    const message = pressureMessage(
      [
        { taskId: 'a', dueDate: '2026-09-29', remainingMinutes: 250, freeMinutes: 150, shortfallMinutes: 100 },
        { taskId: 'b', dueDate: '2026-09-25', remainingMinutes: 90, freeMinutes: 60, shortfallMinutes: 30 },
      ],
      [{ id: 'a', title: 'Fizik ödevi' }],
    );
    expect(message).toBe(
      '29 Eyl teslimli "Fizik ödevi" için 4 sa 10 dk iş var; o güne kadar boş kapasiten 2 sa 30 dk. 1 sa 40 dk açık (+1 teslim daha sıkışık).',
    );
  });
});

describe('etiket filtresi', () => {
  it('öğrenme kartı hem Concepts hem Feynman çipinde sayılır', () => {
    const learning = task('l', { type: 'learning' });
    const steps = [
      task('c', { type: 'concept_note', parentTaskId: 'l' }),
      task('f', { type: 'feynman', parentTaskId: 'l' }),
    ];
    const all = [learning, ...steps];
    const cards = boardTasksOf(all, TODAY, new Map());
    expect(countGroups(cards, groupsResolver(all))).toEqual({ concepts: 1, quiz: 0, feynman: 1, homework: 0 });
  });

  it('Ödev çipi yalnızca kendisi ödev olan kartları bulur', () => {
    const odev = task('o', { type: 'derivation', source: 'homework' });
    const odevStep = task('os', { type: 'derivation', source: 'homework', parentTaskId: 'o' });
    // Steps a check-in once filed as homework under a plain Feynman card.
    const feynman = task('f', { type: 'feynman', source: 'ai_weekly_plan' });
    const feynmanStep = task('fs', { type: 'feynman', source: 'homework', parentTaskId: 'f' });
    const all = [odev, odevStep, feynman, feynmanStep];
    const cards = boardTasksOf(all, TODAY, new Map());
    expect(countGroups(cards, groupsResolver(all))).toEqual({ concepts: 0, quiz: 0, feynman: 1, homework: 1 });
  });

  it('çipin gizlediği kartın adımları kendi kartı olarak ortaya çıkmaz', () => {
    const learning = task('l', { type: 'learning', source: 'ai_weekly_plan' });
    const steps = [
      task('c', { type: 'concept_note', source: 'ai_weekly_plan', parentTaskId: 'l' }),
      task('f', { type: 'feynman', source: 'ai_weekly_plan', parentTaskId: 'l' }),
    ];
    const odev = task('o', { source: 'homework', dueDate: TODAY });
    const all = [learning, ...steps, odev];
    const groupsOf = groupsResolver(all);
    const visible = boardTasksOf(all, TODAY, new Map()).filter((card) => groupsOf(card).has('homework'));
    const { sections } = buildSections(withTheirSteps(visible, all), TODAY, new Map());
    expect(sections.flatMap((section) => section.data.map((card) => card.id))).toEqual(['o']);
  });
});

describe('bugünün yükü', () => {
  it('kapsayıcıyı değil adımlarını sayar ve ödev payını ekler', () => {
    const parent = task('p', { estimatedMinutes: 55 });
    const steps = [task('c', { parentTaskId: 'p', estimatedMinutes: 25 }), task('f', { parentTaskId: 'p', estimatedMinutes: 30 })];
    const load = freeTodayMinutes({
      today: TODAY,
      tasks: [parent, ...steps],
      shares: new Map([['odev', { minutes: 20, count: null }]]),
      capacityByWeekday: everyDay(150),
    });
    expect(load).toEqual({ budget: 150, booked: 75, free: 75 });
  });
});

describe('MAS derin işi', () => {
  it('günün bütçesinden düşer; ödev payı da kalan süreden ayrılır', () => {
    const homework = task('odev', { source: 'homework', dueDate: '2026-09-24', targetCount: null, estimatedMinutes: 120 });
    const plain = buildWorkload({
      today: TODAY,
      horizonEnd: '2026-09-30',
      board: [homework],
      scheduled: [],
      measuredMinutes: new Map(),
      capacityByWeekday: everyDay(120),
    });
    const narrowed = buildWorkload({
      today: TODAY,
      horizonEnd: '2026-09-30',
      board: [homework],
      scheduled: [],
      measuredMinutes: new Map(),
      capacityByWeekday: everyDay(120),
      reservedByDate: { [TODAY]: 90 },
    });
    expect((narrowed.shares.get('odev')?.minutes ?? 0) < (plain.shares.get('odev')?.minutes ?? 0)).toBe(true);

    const free = freeTodayMinutes({ today: TODAY, tasks: [], shares: new Map(), capacityByWeekday: everyDay(120), reservedByDate: { [TODAY]: 90 } });
    expect(free).toEqual({ budget: 30, booked: 0, free: 30 });
  });
});
