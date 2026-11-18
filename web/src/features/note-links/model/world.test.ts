import { parseWikiLinks } from '@domain/note-links';
import type { Mentionables } from '@entities/assistant';
import type { Note } from '@entities/note';
import { describe, expect, it } from 'vitest';
import { outgoingOf } from './connections';
import { buildLinkWorld, resolveLink } from './world';

const TOPIC = 'd1c00000-0000-4000-8000-000000000001';
const GONE = 'd1c00000-0000-4000-8000-000000000009';

const note = (id: string, title: string, extra: Partial<Note> = {}): Note => ({
  id,
  title,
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
  ...extra,
});

const source: Mentionables = {
  courses: [{ id: 'c1', name: 'Fizik II', code: 'PHYS102' }],
  topics: [{ id: TOPIC, title: 'Gauss Yasası', week: 3, position: 0, courseId: 'c1' }],
  exams: [],
  tasks: [],
  attachments: [],
  mistakes: [],
  notes: [],
};

describe('the link world', () => {
  const world = buildLinkWorld([note('n1', 'Carnot [özet]'), note('n2', 'Arşivde', { archivedAt: '2026-10-02T00:00:00Z' })], source);

  it('[[ offers live notes by a title a link can hold, then rows with their place', () => {
    expect(world.targets.map((target) => [target.kind, target.insert])).toEqual([
      ['note', 'Carnot özet'],
      ['course', 'course:c1|Fizik II'],
      ['topic', `topic:${TOPIC}|Gauss Yasası`],
    ]);
    expect(world.targets[2]?.detail).toBe('Fizik II · 3. hafta');
  });

  it('a link resolves to its note, a note not written yet, a row, or what is gone', () => {
    const [toNote, ghost, row, gone] = parseWikiLinks(`[[carnot özet#Verim]] [[Yeni kavram]] [[topic:${TOPIC}|eski ad]] [[topic:${GONE}|silinen]]`);
    expect(resolveLink(world, toNote!)).toMatchObject({ kind: 'note', path: '/notes/n1?h=Verim' });
    expect(resolveLink(world, ghost!)).toEqual({ kind: 'ghost', title: 'Yeni kavram' });
    expect(resolveLink(world, row!)).toMatchObject({ kind: 'row', row: { label: 'Gauss Yasası', path: `/topics/${TOPIC}` } });
    expect(resolveLink(world, gone!)).toEqual({ kind: 'missing', label: 'silinen' });
  });

  it('what a text links to, each target once', () => {
    const out = outgoingOf('[[Carnot özet]] [[carnot ÖZET|x]] [[#Başlık]] [[Yeni]]', world);
    expect(out.map((item) => [item.resolved.kind, item.count])).toEqual([
      ['note', 2],
      ['ghost', 1],
    ]);
  });
});
