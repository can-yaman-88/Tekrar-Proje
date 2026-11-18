import type { Note } from '@entities/note';
import { describe, expect, it } from 'vitest';
import { applyConditions, matchesCondition, parseConditions } from './conditions';

const note = (extra: Partial<Note>): Note => ({
  id: 'n',
  title: 'Not',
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
  kind: 'concept',
  dailyDate: null,
  tags: ['formül'],
  archivedAt: null,
  properties: { status: 'tekrar', confidence: 2, kaynak: 'Çengel' },
  createdAt: '2026-10-01T10:00:00Z',
  updatedAt: '2026-10-30T10:00:00Z',
  ...extra,
});

const context = { backlinks: new Map([['n', 2]]), now: new Date('2026-11-01T10:00:00Z').getTime() };

describe('note conditions', () => {
  it('each field reads the note its own way', () => {
    const one = note({});
    expect(matchesCondition(one, { field: 'status', op: 'is', value: 'tekrar' }, context)).toBe(true);
    expect(matchesCondition(one, { field: 'confidence', op: 'lte', value: 2 }, context)).toBe(true);
    expect(matchesCondition(one, { field: 'confidence', op: 'gte', value: 3 }, context)).toBe(false);
    expect(matchesCondition(one, { field: 'tag', op: 'has', value: '#FORMUL' }, context)).toBe(true);
    expect(matchesCondition(one, { field: 'updated', op: 'within', value: 7 }, context)).toBe(true);
    expect(matchesCondition(one, { field: 'links', op: 'gte', value: 2 }, context)).toBe(true);
    expect(matchesCondition(one, { field: 'property', key: 'kaynak', op: 'is', value: 'cengel' }, context)).toBe(true);
    expect(matchesCondition(one, { field: 'course', op: 'is', value: 'general' }, context)).toBe(true);
  });

  it('a project\'s note answers to its project, not to "Genel"', () => {
    const inProject = note({ projectId: 'p1', projectTitle: 'Uygulama' });
    expect(matchesCondition(inProject, { field: 'course', op: 'is', value: 'project:p1' }, context)).toBe(true);
    expect(matchesCondition(inProject, { field: 'course', op: 'is', value: 'general' }, context)).toBe(false);
    expect(matchesCondition(inProject, { field: 'course', op: 'is_not', value: 'project:p2' }, context)).toBe(true);
  });

  it('every condition must hold; what does not parse is dropped', () => {
    const conditions = parseConditions(JSON.stringify([{ field: 'kind', op: 'is', value: 'concept' }, { field: 'status', op: 'is', value: 'tamam' }, { field: 'nope' }]));
    expect(conditions).toHaveLength(2);
    expect(applyConditions([note({})], conditions, context)).toHaveLength(0);
    expect(parseConditions('{bozuk')).toEqual([]);
  });
});
