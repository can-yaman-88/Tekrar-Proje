import type { Note } from '@entities/note';
import { describe, expect, it } from 'vitest';
import { dailyStrip, filterHub, hubFacets, isHubView, sortHub } from './hub';

const note = (id: string, changes: Partial<Note> = {}): Note => ({
  id,
  title: `Not ${id}`,
  body: '',
  origin: 'own',
  courseId: null,
  courseName: null,
  courseColor: null,
  topicId: null,
  topicTitle: null,
  topicWeek: null,
  taskId: null,
  taskTitle: null,
  projectId: null,
  projectTitle: null,
  projectColor: null,
  projectPageId: null,
  projectPageTitle: null,
  sourceMessageId: null,
  sourceThreadId: null,
  starredAt: null,
  kind: 'general',
  dailyDate: null,
  tags: [],
  properties: {},
  archivedAt: null,
  createdAt: '2026-10-01T10:00:00Z',
  updatedAt: '2026-10-01T10:00:00Z',
  ...changes,
});

const NOTES: Note[] = [
  note('a', { title: 'Carnot çevrimi', kind: 'concept', tags: ['Formül'], courseId: 'c1', courseName: 'Termo', updatedAt: '2026-10-05T10:00:00Z' }),
  note('b', { title: 'Entropi', kind: 'lecture', starredAt: '2026-10-02T00:00:00Z', courseId: 'c1', courseName: 'Termo', createdAt: '2026-10-03T00:00:00Z' }),
  note('c', { title: '2026-10-31', kind: 'daily', dailyDate: '2026-10-31', body: 'Bugün ısı makineleri.' }),
  note('d', { title: 'Eski', archivedAt: '2026-10-04T00:00:00Z', tags: ['formül'] }),
];

describe('filterHub', () => {
  const none = new Set<string>();
  const all = { view: 'all' as const, tag: null, course: null, query: '' };

  it('keeps the archive out of every view but its own', () => {
    expect(filterHub(NOTES, all, none).map((one) => one.id)).toEqual(['a', 'b', 'c']);
    expect(filterHub(NOTES, { ...all, view: 'archive' }, none).map((one) => one.id)).toEqual(['d']);
  });

  it('narrows by view, kind, tag (case and Turkish letters aside), course and words', () => {
    expect(filterHub(NOTES, { ...all, view: 'starred' }, none).map((one) => one.id)).toEqual(['b']);
    expect(filterHub(NOTES, { ...all, view: 'daily' }, none).map((one) => one.id)).toEqual(['c']);
    expect(filterHub(NOTES, { ...all, view: 'kind:concept' }, none).map((one) => one.id)).toEqual(['a']);
    expect(filterHub(NOTES, { ...all, tag: 'FORMÜL' }, none).map((one) => one.id)).toEqual(['a']);
    expect(filterHub(NOTES, { ...all, course: 'general' }, none).map((one) => one.id)).toEqual(['c']);
    expect(filterHub(NOTES, { ...all, query: 'isi makine' }, none).map((one) => one.id)).toEqual(['c']);
    expect(filterHub(NOTES, { ...all, query: '#formul' }, none).map((one) => one.id)).toEqual(['a']);
    expect(filterHub(NOTES, { ...all, view: 'orphans' }, new Set(['b'])).map((one) => one.id)).toEqual(['b']);
  });
});

describe('a MAS project\'s notes in the hub', () => {
  const none = new Set<string>();
  const all = { view: 'all' as const, tag: null, course: null, query: '' };
  const withProject = [
    ...NOTES,
    note('p', { title: 'Giriş akışı', projectId: 'p1', projectTitle: 'Uygulama', projectPageId: 'pg1', projectPageTitle: 'Kimlik' }),
    note('q', { title: 'Yol haritası', projectId: 'p1', projectTitle: 'Uygulama' }),
  ];

  it('is filtered by its project, never as "Genel" nor as a course', () => {
    expect(filterHub(withProject, { ...all, course: 'project:p1' }, none).map((one) => one.id)).toEqual(['p', 'q']);
    expect(filterHub(withProject, { ...all, course: 'general' }, none).map((one) => one.id)).toEqual(['c']);
    expect(filterHub(withProject, { ...all, course: 'c1' }, none).map((one) => one.id)).toEqual(['a', 'b']);
  });

  it('is found by its project\'s and page\'s names', () => {
    expect(filterHub(withProject, { ...all, query: 'uygulama kimlik' }, none).map((one) => one.id)).toEqual(['p']);
  });

  it('is counted under Proje, apart from the courses', () => {
    const facets = hubFacets(withProject, none);
    expect(facets.projects).toEqual([{ value: 'project:p1', label: 'Uygulama', count: 2 }]);
    expect(facets.courses.map((course) => course.value)).toEqual(['c1', 'general']);
  });
});

describe('sortHub', () => {
  it('by last change, by creation, by name, by links', () => {
    expect(sortHub(NOTES.slice(0, 3), 'updated', new Map()).map((one) => one.id)).toEqual(['a', 'b', 'c']);
    expect(sortHub(NOTES.slice(0, 3), 'created', new Map()).map((one) => one.id)).toEqual(['b', 'a', 'c']);
    expect(sortHub(NOTES.slice(0, 3), 'name', new Map()).map((one) => one.id)).toEqual(['c', 'a', 'b']);
    expect(sortHub(NOTES.slice(0, 3), 'links', new Map([['c', 3], ['b', 1]])).map((one) => one.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('hubFacets', () => {
  it('counts what each view, kind, course and tag holds; the archive apart', () => {
    const facets = hubFacets(NOTES, new Set(['a', 'd']));
    expect(facets).toMatchObject({ all: 3, starred: 1, daily: 1, orphans: 1, archive: 1 });
    expect(facets.kinds.get('concept')).toBe(1);
    expect(facets.courses).toEqual([
      { value: 'c1', label: 'Termo', count: 2 },
      { value: 'general', label: 'Genel', count: 1 },
    ]);
    expect(facets.projects).toEqual([]);
    expect(facets.tags).toEqual([{ value: 'Formül', label: 'Formül', count: 1 }]);
  });
});

describe('dailyStrip and isHubView', () => {
  it('the last days, today last, each with its note', () => {
    const strip = dailyStrip(NOTES, '2026-11-01', 3);
    expect(strip).toEqual([
      { date: '2026-10-30', noteId: null },
      { date: '2026-10-31', noteId: 'c' },
      { date: '2026-11-01', noteId: null },
    ]);
  });

  it('only known views are read from the address', () => {
    expect(isHubView('kind:feynman')).toBe(true);
    expect(isHubView('kind:daily')).toBe(false);
    expect(isHubView('nonsense')).toBe(false);
  });
});
