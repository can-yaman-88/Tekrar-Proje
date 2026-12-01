import { describe, expect, it } from 'vitest';
import {
  effortBetween,
  groupMasTasks,
  guessLinkKind,
  lastWorkedLabel,
  nextProjectColor,
  normaliseLinkUrl,
  PROJECT_COLORS,
  projectCounts,
  senderName,
  type MasTask,
  type MasWorkSession,
} from './mas';

const TODAY = '2026-10-23';

const task = (id: string, over: Partial<MasTask> = {}): MasTask => ({
  id,
  pageId: null,
  startTime: null,
  priority: 0,
  checklist: [],
  routineId: null,
  routineDate: null,
  projectId: null,
  title: `Görev ${id}`,
  note: null,
  scheduledDate: TODAY,
  dueDate: null,
  estimatedMinutes: 15,
  consumesCapacity: false,
  status: 'todo',
  completedAt: null,
  sourceKind: 'manual',
  sourceRadarId: null,
  milestoneId: null,
  createdAt: '2026-10-20T08:00:00Z',
  ...over,
});

describe('MAS panosu', () => {
  it('görevleri günlere ayırır; gecikmiş açık iş en üstte, eski bitmiş iş panodan çıkar', () => {
    const sections = groupMasTasks(
      [
        task('bugun'),
        task('yarin', { scheduledDate: '2026-10-24' }),
        task('hafta', { scheduledDate: '2026-10-27' }),
        task('sonra', { scheduledDate: '2026-11-15' }),
        task('gunsuz', { scheduledDate: null }),
        task('gecikmis', { scheduledDate: '2026-10-20' }),
        task('eski-bitmis', { scheduledDate: '2026-10-10', status: 'done', completedAt: '2026-10-10T10:00:00Z' }),
        task('bugun-bitti', { status: 'done', completedAt: '2026-10-23T09:00:00Z' }),
      ],
      TODAY,
    );
    expect(sections.map((s) => [s.section, s.tasks.map((t) => t.id)])).toEqual([
      ['overdue', ['gecikmis']],
      ['today', ['bugun', 'bugun-bitti']],
      ['tomorrow', ['yarin']],
      ['week', ['hafta']],
      ['later', ['sonra']],
      ['undated', ['gunsuz']],
    ]);
  });

  it('proje filtresi yalnızca o projenin görevlerini bırakır', () => {
    const sections = groupMasTasks([task('a', { projectId: 'p1' }), task('b')], TODAY, 'p1');
    expect(sections.flatMap((s) => s.tasks.map((t) => t.id))).toEqual(['a']);
  });

  it('proje kartı: açık, biten ve açık dakika', () => {
    expect(
      projectCounts('p1', [
        task('a', { projectId: 'p1', estimatedMinutes: 60 }),
        task('b', { projectId: 'p1', status: 'done' }),
        task('c', { projectId: 'p1', status: 'skipped' }),
        task('d', { projectId: 'p2' }),
      ]),
    ).toEqual({ open: 1, done: 1, openMinutes: 60 });
  });

  it('gönderen adı ve yeni projenin rengi', () => {
    expect(senderName('"Ayşe Yılmaz" <ayse@uni.edu>')).toBe('Ayşe Yılmaz');
    expect(senderName('<ayse@uni.edu>')).toBe('ayse@uni.edu');
    expect(nextProjectColor([{ color: PROJECT_COLORS[0] }])).toBe(PROJECT_COLORS[1]);
  });
});

describe('proje atölyesi', () => {
  const session = (id: string, over: Partial<MasWorkSession> = {}): MasWorkSession => ({
    id,
    taskId: null,
    projectId: 'p1',
    startedAt: '2026-10-27T09:00:00Z',
    endedAt: '2026-10-27T10:00:00Z',
    minutes: 60,
    ...over,
  });
  const localDate = (timestamp: string) => timestamp.slice(0, 10);

  it('efor: sayaçla ölçülen süre, ölçülmemiş bitmiş işlerde tahmin; bir dakikadan kısa oturum ölçüm sayılmaz', () => {
    const tasks = [
      task('olculen', { projectId: 'p1', status: 'done', completedAt: '2026-10-27T10:00:00Z', estimatedMinutes: 30 }),
      task('tahmini', { projectId: 'p1', status: 'done', completedAt: '2026-10-28T08:00:00Z', estimatedMinutes: 45 }),
      task('kisa', { projectId: 'p1', status: 'done', completedAt: '2026-10-28T09:00:00Z', estimatedMinutes: 20 }),
      task('baska', { projectId: 'p2', status: 'done', completedAt: '2026-10-28T09:00:00Z', estimatedMinutes: 90 }),
      task('gecen-hafta', { projectId: 'p1', status: 'done', completedAt: '2026-10-19T09:00:00Z', estimatedMinutes: 90 }),
    ];
    const sessions = [session('s1', { taskId: 'olculen' }), session('s2', { taskId: 'kisa', minutes: 0, startedAt: '2026-10-28T09:00:00Z' })];
    expect(effortBetween({ projectId: 'p1', tasks, sessions, from: '2026-10-26', to: '2026-11-01', localDate })).toEqual({
      measured: 60,
      estimated: 65,
      total: 125,
    });
  });

  it('bağlantılar: adres tamamlanır, türü sitesinden tahmin edilir', () => {
    expect(normaliseLinkUrl('github.com/can/okuma')).toBe('https://github.com/can/okuma');
    expect(normaliseLinkUrl('javascript:alert(1)')).toBeNull();
    expect(normaliseLinkUrl('iki kelime')).toBeNull();
    expect(guessLinkKind('https://github.com/can/okuma')).toBe('repo');
    expect(guessLinkKind('https://www.figma.com/file/x')).toBe('design');
    expect(guessLinkKind('https://okuma.vercel.app')).toBe('live');
    expect(guessLinkKind('https://docs.google.com/document/x')).toBe('docs');
    expect(guessLinkKind('https://example.com')).toBe('other');
  });

  it('son çalışma: bugün, dün, günler, haftalar', () => {
    expect(lastWorkedLabel(null, '2026-10-28', localDate)).toBeNull();
    expect(lastWorkedLabel('2026-10-28T08:00:00Z', '2026-10-28', localDate)).toBe('bugün');
    expect(lastWorkedLabel('2026-10-27T08:00:00Z', '2026-10-28', localDate)).toBe('dün');
    expect(lastWorkedLabel('2026-10-23T08:00:00Z', '2026-10-28', localDate)).toBe('5 gün önce');
    expect(lastWorkedLabel('2026-10-07T08:00:00Z', '2026-10-28', localDate)).toBe('3 hafta önce');
  });
});
