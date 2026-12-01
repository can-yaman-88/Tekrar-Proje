import { assertEquals } from 'jsr:@std/assert@1';
import {
  checklistProgress,
  cleanChecklist,
  clockOf,
  dayLoad,
  freeWindows,
  nextFreeStart,
  parseQuickTask,
  readChecklist,
  routineDays,
  routineOccurs,
  sortDayTasks,
  timelineLayout,
  timeOfDay,
  timeRangeLabel,
  unwrittenRoutineDays,
  weekdaysLabel,
  weekdaysOf,
} from './mas-day.ts';

Deno.test('a time of day is read however the student writes it', () => {
  assertEquals(timeOfDay('9'), '09:00');
  assertEquals(timeOfDay('9:5'), '09:50');
  assertEquals(timeOfDay('09:30:00'), '09:30');
  assertEquals(timeOfDay('0930'), '09:30');
  assertEquals(timeOfDay('18.45'), '18:45');
  assertEquals(timeOfDay('24:00'), null);
  assertEquals(timeOfDay('akşam'), null);
  assertEquals(timeOfDay(null), null);
  assertEquals(clockOf(23 * 60 + 50 + 30), '00:20');
  assertEquals(timeRangeLabel('09:30', 45), '09:30–10:15');
});

Deno.test('a checklist keeps real steps, unique ids, at most thirty', () => {
  let next = 0;
  const makeId = () => `n${++next}`;
  const clean = cleanChecklist([{ id: 'a', text: '  Süt  al ', done: true }, { id: 'a', text: 'Ekmek' }, { text: '   ' }], makeId);
  assertEquals(clean, [
    { id: 'a', text: 'Süt al', done: true },
    { id: 'n1', text: 'Ekmek', done: false },
  ]);
  assertEquals(cleanChecklist(Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, text: `adım ${i}` })), makeId).length, 30);
  assertEquals(readChecklist([{ id: 'a', text: 'x', done: false }, { id: 3 }, 'z']), [{ id: 'a', text: 'x', done: false }]);
  assertEquals(readChecklist(null), []);
  assertEquals(checklistProgress(clean), { done: 1, total: 2 });
});

const task = (id: string, startTime: string | null, minutes: number, extra: Partial<{ priority: 0 | 1 | 2 | 3; status: 'todo' | 'done' | 'skipped' }> = {}) => ({
  id,
  title: id,
  scheduledDate: '2026-11-20',
  startTime,
  estimatedMinutes: minutes,
  priority: extra.priority ?? 0,
  status: extra.status ?? 'todo',
  createdAt: `2026-11-20T0${id.length}:00:00Z`,
});

Deno.test('the day reads timed tasks by time, then the rest by priority, finished ones last', () => {
  const sorted = sortDayTasks([
    task('a', null, 15),
    task('b', '14:00', 30),
    task('c', null, 15, { priority: 3 }),
    task('d', '09:00', 30, { status: 'done' }),
    task('e', '08:00', 30),
  ]);
  assertEquals(sorted.map((one) => one.id), ['e', 'b', 'c', 'a', 'd']);
  assertEquals(dayLoad([task('a', null, 15), task('b', '14:00', 30, { status: 'done' }), task('c', null, 60, { status: 'skipped' })]), {
    count: 2,
    done: 1,
    plannedMinutes: 45,
    doneMinutes: 30,
    openMinutes: 15,
    timedMinutes: 30,
  });
});

Deno.test('overlapping blocks share the width of the timeline', () => {
  const blocks = timelineLayout([
    { id: 'a', startTime: '09:00', estimatedMinutes: 60 },
    { id: 'b', startTime: '09:30', estimatedMinutes: 30 },
    { id: 'c', startTime: '09:45', estimatedMinutes: 30 },
    { id: 'd', startTime: '11:00', estimatedMinutes: 5 },
  ]);
  const byId = new Map(blocks.map((block) => [block.id, block]));
  assertEquals([byId.get('a')!.column, byId.get('b')!.column, byId.get('c')!.column], [0, 1, 2]);
  assertEquals(byId.get('a')!.columns, 3);
  assertEquals({ ...byId.get('d')!, id: 'd' }, { id: 'd', start: 660, end: 675, column: 0, columns: 1 });
});

Deno.test('the next free stretch of the day is found between timed tasks', () => {
  const day = [task('a', '09:00', 60), task('b', '10:30', 30), task('c', '12:00', 30, { status: 'skipped' })];
  assertEquals(nextFreeStart(day, 30, '08:50'), '10:00');
  assertEquals(nextFreeStart(day, 45, '09:10'), '11:00');
  assertEquals(nextFreeStart(day, 30, '07:02'), '07:05');
  assertEquals(nextFreeStart([task('a', '22:30', 60)], 60, '22:40'), null);
});

Deno.test('quick add reads the time, the minutes, the priority, the project and the day off the line', () => {
  const projects = [
    { id: 'p1', title: 'Portfolyo sitesi' },
    { id: 'p2', title: 'Ev işleri' },
    { id: 'p3', title: 'Eski', status: 'completed' },
  ];
  assertEquals(parseQuickTask('Market alışverişi 18:30 45dk !! #ev yarın', projects), {
    title: 'Market alışverişi',
    startTime: '18:30',
    minutes: 45,
    priority: 2,
    projectId: 'p2',
    dayOffset: 1,
  });
  assertEquals(parseQuickTask('Ana sayfayı bitir @9 1,5sa #portf', projects), {
    title: 'Ana sayfayı bitir',
    startTime: '09:00',
    minutes: 90,
    priority: 0,
    projectId: 'p1',
    dayOffset: null,
  });
  // An unknown project stays in the title; a finished one is not picked.
  assertEquals(parseQuickTask('Not al #eski', projects).projectId, null);
  assertEquals(parseQuickTask('Not al #eski', projects).title, 'Not al #eski');
  // Nothing left but the marks: the words stay as they were.
  assertEquals(parseQuickTask('18:30', projects).title, '18:30');
  assertEquals(parseQuickTask('2 saat yüz', projects).minutes, 120);
});

Deno.test('a routine comes on its weekdays, between its first and last day, while active', () => {
  const routine = { weekdays: [1, 3, 5], startsOn: '2026-11-18', endsOn: '2026-11-30', active: true };
  // 2026-11-16 is a Monday.
  assertEquals(routineOccurs(routine, '2026-11-16'), false);
  assertEquals(routineDays(routine, '2026-11-16', '2026-12-04'), ['2026-11-18', '2026-11-20', '2026-11-23', '2026-11-25', '2026-11-27', '2026-11-30']);
  assertEquals(routineOccurs({ ...routine, active: false }, '2026-11-20'), false);
  assertEquals(weekdaysLabel([1, 2, 3, 4, 5, 6, 7]), 'Her gün');
  assertEquals(weekdaysLabel([5, 1, 3]), 'Pzt · Çar · Cum');
  assertEquals(weekdaysLabel([1, 2, 3, 4, 5]), 'Hafta içi');
  assertEquals(weekdaysOf('Pazartesi, çarşamba ve cuma'), [1, 3, 5]);
  assertEquals(weekdaysOf('hafta sonu'), [6, 7]);
  assertEquals(weekdaysOf('cumartesi'), [6]);
});

Deno.test('the study side counts the routine days not written yet, from today on', () => {
  const routines = [
    { id: 'r1', title: 'Portfolyo', weekdays: [1, 2, 3, 4, 5, 6, 7], startsOn: '2026-11-01', endsOn: null, active: true, estimatedMinutes: 30, consumesCapacity: true, projectStatus: 'active' },
    { id: 'r2', title: 'Uyuyan', weekdays: [1, 2, 3, 4, 5, 6, 7], startsOn: '2026-11-01', endsOn: null, active: true, estimatedMinutes: 30, consumesCapacity: true, projectStatus: 'paused' },
  ];
  const days = unwrittenRoutineDays(routines, new Set(['r1:2026-11-20']), '2026-11-18', '2026-11-22', '2026-11-20');
  assertEquals(days.map((day) => `${day.routineId}:${day.date}`), ['r1:2026-11-21', 'r1:2026-11-22']);
});

Deno.test('the free stretches of a day lie between its timed tasks', () => {
  const day = [task('a', '09:00', 60), task('b', '10:10', 20), task('c', '12:00', 30, { status: 'skipped' })];
  assertEquals(freeWindows(day, '08:00', '12:00'), [
    { start: '08:00', end: '09:00', minutes: 60 },
    { start: '10:30', end: '12:00', minutes: 90 },
  ]);
  assertEquals(freeWindows([task('a', '07:00', 600)], '08:00', '12:00'), []);
});
