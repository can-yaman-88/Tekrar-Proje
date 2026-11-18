import type { LibraryPlaces } from '@entities/attachment';
import type { Note } from '@entities/note';
import { describe, expect, it } from 'vitest';
import { notesInFolder } from './notes';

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
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
  ...changes,
});

const PLACES: LibraryPlaces = { courses: [], topics: [], exams: [], projects: [], projectPages: [] };
const NOTES = [
  note('topic', { courseId: 'c1', topicId: 't1' }),
  note('general'),
  note('project', { projectId: 'p1' }),
  note('page', { projectId: 'p1', projectPageId: 'pg1' }),
];
const ids = (notes: readonly Note[]) => notes.map((one) => one.id);

describe('notesInFolder', () => {
  it('a project folder holds its notes, its pages\' too; a page folder its own', () => {
    expect(ids(notesInFolder(NOTES, { kind: 'project', id: 'p1' }, PLACES))).toEqual(['project', 'page']);
    expect(ids(notesInFolder(NOTES, { kind: 'projectPage', id: 'pg1' }, PLACES))).toEqual(['page']);
  });

  it('Genel holds neither a course\'s nor a project\'s notes', () => {
    expect(ids(notesInFolder(NOTES, { kind: 'general' }, PLACES))).toEqual(['general']);
  });
});
