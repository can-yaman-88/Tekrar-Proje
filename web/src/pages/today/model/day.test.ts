import { toTaskCardModel, type Task } from '@entities/task';
import { describe, expect, it } from 'vitest';
import type { TaskSection } from './board';
import { arrangeDay } from './day';
import { noticesOf, type NoticeFacts } from './notices';
import { upcomingOf } from './upcoming';

const TODAY = '2027-01-20';

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  type: 'concept_note',
  title: `Görev ${id}`,
  instructions: null,
  targetCount: null,
  completedCount: 0,
  correctCount: null,
  estimatedMinutes: 30,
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
  topic: { id: 'top', title: 'Konu' },
  course: { id: 'c1', name: 'Fizik', code: 'PHYS 101', colorHex: null },
  attachmentCount: 0,
  planReason: null,
  ...over,
});
const card = (id: string, over: Partial<Task> = {}, steps: Task[] = []) => toTaskCardModel(task(id, over), TODAY, null, steps);
const ids = (cards: readonly { id: string }[]) => cards.map((one) => one.id);

describe('sıradaki iş', () => {
  const sections: TaskSection[] = [
    { key: 'overdue', data: [card('gec', { dueDate: '2027-01-18' })] },
    { key: 'today', data: [card('acil', { isPriority: true }), card('grup', {}, [task('adim', { parentTaskId: 'grup' })]), card('son')] },
    { key: 'done', data: [card('biten', { status: 'completed' })] },
  ];

  it('önce acil, sonra geciken, sonra bugünün işleri gelir; biri sıradaki, kalanı listede', () => {
    const day = arrangeDay(sections, null);
    expect(day.next?.id).toBe('acil');
    expect(ids(day.rest)).toEqual(['gec', 'grup', 'son']);
    expect(ids(day.done)).toEqual(['biten']);
  });

  it('sayacı açık görev, bir adımı bile olsa, sıradaki iş olur', () => {
    expect(arrangeDay(sections, 'son').next?.id).toBe('son');
    const day = arrangeDay(sections, 'adim');
    expect(day.next?.id).toBe('grup');
    expect(ids(day.rest)).toEqual(['acil', 'gec', 'son']);
  });

  it('başka yerdeki bir sayaç sırayı bozmaz; iş kalmayınca sıradaki boştur', () => {
    expect(arrangeDay(sections, 'baska').next?.id).toBe('acil');
    expect(arrangeDay([{ key: 'done', data: [card('biten', { status: 'completed' })] }], null).next).toBeNull();
  });
});

describe('uyarılar', () => {
  const calm: NoticeFacts = {
    isStale: false,
    setupNext: null,
    hasPressure: false,
    questions: { count: 0, urgent: false },
    late: 0,
    schoolUpdates: 0,
    daysSinceReport: 0,
    cardDrafts: 0,
  };

  it('söyleyecek bir şey yoksa hiçbiri çıkmaz', () => {
    expect(noticesOf(calm)).toEqual([]);
    // Yeni öğrenci hiç değerlendirme yazmadı: bu bir uyarı değil.
    expect(noticesOf({ ...calm, daysSinceReport: null })).toEqual([]);
    expect(noticesOf({ ...calm, daysSinceReport: 1 })).toEqual([]);
  });

  it('en acil olan başta durur', () => {
    const all = noticesOf({
      isStale: true,
      setupNext: 'Sınavların',
      hasPressure: true,
      questions: { count: 2, urgent: false },
      late: 3,
      schoolUpdates: 1,
      daysSinceReport: 4,
      cardDrafts: 5,
    });
    expect(all.map((notice) => notice.id)).toEqual(['stale', 'setup', 'pressure', 'question', 'late', 'school', 'gap', 'drafts']);
    expect(all.find((notice) => notice.id === 'gap')?.title).toBe('4 gündür günü kapatmadın');
  });
});

describe('en yakın sınav ya da teslim', () => {
  const course = { id: 'c1', name: 'Fizik', code: 'PHYS 101', colorHex: null };
  const exam = (id: string, examDate: string, startTime: string | null = null) => ({ id, kind: 'midterm' as const, title: `Vize ${id}`, examDate, startTime, course, topicCount: 0 });

  it('sınav ve teslimleri tarih sırasına koyar; aynı günde sınav önce', () => {
    const items = upcomingOf(
      [exam('b', '2027-01-25', '09:00:00'), exam('gecmis', '2027-01-10')],
      [
        task('odev', { source: 'homework', dueDate: '2027-01-25' }),
        task('yakin', { source: 'homework', dueDate: '2027-01-21' }),
        task('biten', { source: 'homework', dueDate: '2027-01-21', status: 'completed' }),
        task('dongu', { dueDate: '2027-01-21' }),
        task('parca', { source: 'homework', dueDate: '2027-01-21', parentTaskId: 'yakin' }),
      ],
      TODAY,
    );
    expect(items.map((item) => item.key)).toEqual(['deadline-yakin', 'exam-b', 'deadline-odev']);
    expect(items[0]).toMatchObject({ countdown: 'Yarın', isClose: true, course: 'PHYS 101' });
    expect(items[1]).toMatchObject({ countdown: '5 gün', isClose: false });
    expect(items[1]?.dayLabel).toContain('09:00');
  });
});
