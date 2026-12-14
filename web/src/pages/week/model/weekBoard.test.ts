import type { Task } from '@entities/task';
import { describe, expect, it } from 'vitest';
import { buildWeekBoard, dayLoad } from './weekBoard';

const WEEK = '2026-10-12'; // Monday
const task = (id: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    type: 'quiz',
    title: id,
    instructions: null,
    targetCount: null,
    completedCount: 0,
    correctCount: null,
    estimatedMinutes: 30,
    dueDate: WEEK,
    startsOn: null,
    dayAllocations: null,
    parentTaskId: null,
    status: 'pending',
    confidenceLevel: null,
    source: 'ai_weekly_plan',
    isPriority: false,
    pinned: false,
    completedAt: null,
    planReason: null,
    topic: { id: 't', title: 'Konu' },
    course: { id: 'c', name: 'Fizik', code: null, colorHex: null },
    attachmentCount: 0,
    ...over,
  }) as Task;

describe('hafta panosu', () => {
  it('kartları günlerine koyar ve günün dakikasını adımlardan sayar', () => {
    const learning = task('l', { type: 'learning', estimatedMinutes: 55 });
    const board = buildWeekBoard(
      [
        learning,
        task('c', { type: 'concept_note', parentTaskId: 'l', estimatedMinutes: 25 }),
        task('f', { type: 'feynman', parentTaskId: 'l', estimatedMinutes: 30 }),
        task('q', { dueDate: '2026-10-14' }),
      ],
      WEEK,
      '2026-10-14',
      'all',
    );
    expect(board.days[0]?.items.map((item) => item.card.id)).toEqual(['l']);
    expect(board.days[0]?.minutes).toBe(55);
    expect(board.days[2]?.isToday).toBe(true);
    expect(board.days[2]?.items.map((item) => item.card.id)).toEqual(['q']);
    expect(board.counts).toEqual({ concepts: 1, quiz: 1, feynman: 1, homework: 0 });
  });

  it('başka güne düşen adım o günde kendi kartıyla görünür', () => {
    const board = buildWeekBoard(
      [task('l', { type: 'learning' }), task('f', { type: 'feynman', parentTaskId: 'l', dueDate: '2026-10-13' })],
      WEEK,
      WEEK,
      'all',
    );
    expect(board.days[1]?.items.map((item) => item.card.id)).toEqual(['f']);
  });

  it('filtre adımların etiketiyle de eşleşir', () => {
    const board = buildWeekBoard(
      [task('l', { type: 'learning' }), task('f', { type: 'feynman', parentTaskId: 'l' }), task('q')],
      WEEK,
      WEEK,
      'feynman',
    );
    expect(board.days[0]?.items.map((item) => item.card.id)).toEqual(['l']);
  });

  it('erken biten görev bittiği günde görünür; son tarihinin yükü yalnız açık iş (H3)', () => {
    const board = buildWeekBoard(
      [
        task('erken', { dueDate: '2026-10-15', status: 'completed', completedAt: '2026-10-12T12:00:00Z', estimatedMinutes: 45 }),
        task('acik', { dueDate: '2026-10-15', estimatedMinutes: 60 }),
        // Geçen hafta bitti: bu haftanın panosuna girmez.
        task('gecen', { dueDate: '2026-10-15', status: 'completed', completedAt: '2026-10-09T12:00:00Z' }),
      ],
      WEEK,
      '2026-10-14',
      'all',
    );
    expect(board.days[0]?.items.map((item) => item.card.id)).toEqual(['erken']);
    expect(board.days[0]?.minutes).toBe(45);
    expect(board.days[0]?.doneMinutes).toBe(45);
    expect(board.days[3]?.items.map((item) => item.card.id)).toEqual(['acik']);
    expect(board.days[3]?.minutes).toBe(60);
    expect(board.total).toBe(2);
    expect(board.done).toBe(1);
  });

  it('adımı başka gün biten öğrenme görevi: biten adım kendi gününde ayrı kart', () => {
    const board = buildWeekBoard(
      [
        task('l', { type: 'learning', dueDate: '2026-10-15' }),
        task('c', { type: 'concept_note', parentTaskId: 'l', dueDate: '2026-10-15', status: 'completed', completedAt: '2026-10-13T12:00:00Z', estimatedMinutes: 25 }),
        task('f', { type: 'feynman', parentTaskId: 'l', dueDate: '2026-10-15', estimatedMinutes: 30 }),
      ],
      WEEK,
      '2026-10-14',
      'all',
    );
    expect(board.days[1]?.items.map((item) => item.card.id)).toEqual(['c']);
    expect(board.days[3]?.items.map((item) => item.card.id)).toEqual(['l']);
    expect(board.days[3]?.minutes).toBe(30);
  });

  it('aynı bantta konu sırası (hafta, sıra), sonra döngü adımı; karışık set ve ödev en sonda (H8)', () => {
    const week2 = { id: 'k2', title: 'Hafta 2', weekNumber: 2, position: 0 };
    const week1b = { id: 'k1b', title: 'Hafta 1 ikinci', weekNumber: 1, position: 1 };
    const week1a = { id: 'k1a', title: 'Hafta 1 ilk', weekNumber: 1, position: 0 };
    const board = buildWeekBoard(
      [
        task('odev', { type: 'problem_set', source: 'homework', topic: week1a }),
        task('set', { type: 'mock_exam', topic: week1a }),
        task('k2-quiz', { type: 'quiz', topic: week2 }),
        task('k1b-feynman', { type: 'feynman', topic: week1b }),
        task('k1a-quiz', { type: 'quiz', topic: week1a }),
        task('k1a-konsept', { type: 'concept_note', topic: week1a }),
        task('k1b-konsept', { type: 'concept_note', topic: week1b }),
      ],
      WEEK,
      WEEK,
      'all',
    );
    expect(board.days[0]?.items.map((item) => item.card.id)).toEqual([
      'k1a-konsept',
      'k1a-quiz',
      'k1b-konsept',
      'k1b-feynman',
      'k2-quiz',
      'set',
      'odev',
    ]);
  });

  it('günün içinde açık işler önce (acil en üstte), bitenler sonra', () => {
    const board = buildWeekBoard(
      [
        task('done', { status: 'completed' }),
        task('open'),
        task('urgent', { isPriority: true }),
        task('late', { dueDate: WEEK }),
      ],
      WEEK,
      '2026-10-14',
      'all',
    );
    const monday = board.days[0];
    expect(monday?.items.map((item) => item.card.id)).toEqual(['urgent', 'open', 'late', 'done']);
    expect(monday?.isPast).toBe(true);
    expect(monday?.doneCount).toBe(1);
    expect(monday?.doneMinutes).toBe(30);
    expect(monday?.items[0]?.course).toBe('Fizik');
    expect(monday?.items[0]?.kind).toBe('Sınav');
  });
});

describe('günün yükü', () => {
  const day = (minutes: number, doneMinutes = 0, isPast = false) => ({ minutes, doneMinutes, isPast });

  it('bütçenin içinde: biten ve açık iş bütçeye göre', () => {
    const load = dayLoad(day(120, 30), 180);
    expect(load.label).toBe('2 sa / 3 sa');
    expect(load.tone).toBe('muted');
    expect(load.doneShare).toBeCloseTo(30 / 180);
    expect(load.openShare).toBeCloseTo(90 / 180);
    expect(load.budgetAt).toBeNull();
    expect(load).toMatchObject({ planned: '2 sa', note: '1 sa boş' });
  });

  it('bütçeyi aşınca sarı, ne kadar aştığı ve bütçenin bittiği yer', () => {
    const load = dayLoad(day(240), 180);
    expect(load.label).toBe('4 sa / 3 sa · +1 sa');
    expect(load.tone).toBe('warning');
    expect(load.budgetAt).toBeCloseTo(0.75);
    expect(load).toMatchObject({ planned: '4 sa', note: '+1 sa' });
  });

  it('boş gün ne kadar yer olduğunu söyler; geçmiş boş gün sessiz', () => {
    expect(dayLoad(day(0), 150).label).toBe('2 sa 30 dk yer var');
    expect(dayLoad(day(0, 0, true), 150).label).toBeNull();
  });

  it('dinlenme günü ve bilinmeyen bütçe', () => {
    expect(dayLoad(day(0), 0).label).toBe('dinlenme günü');
    expect(dayLoad(day(45), 0)).toMatchObject({ label: '45 dk · dinlenme günü', tone: 'warning' });
    expect(dayLoad(day(45), null)).toMatchObject({ label: '45 dk', tone: 'muted', doneShare: 0, openShare: 1 });
  });
});
