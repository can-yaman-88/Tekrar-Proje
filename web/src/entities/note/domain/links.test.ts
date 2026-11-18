import { describe, expect, it } from 'vitest';
import { neighbourDays, noteDisplayTitle } from './daily';
import { backlinkCounts, backlinksOf, mentionsOf, type NoteLinkRow, notesByLinkKey, orphanIds } from './links';
import type { Note } from './note';
import { cleanTags } from './note';
import { NOTE_TEMPLATES } from './templates';

const note = (id: string, title: string, body = '', createdAt = '2026-10-01T10:00:00Z', extra: Partial<Note> = {}): Note => ({
  id,
  title,
  body,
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
  createdAt,
  updatedAt: createdAt,
  ...extra,
});

const link = (sourceId: string, targetNoteId: string | null, key: string): NoteLinkRow => ({ sourceId, kind: 'note', key, targetNoteId, targetRowId: null, heading: null, embed: false });

describe('links between notes', () => {
  const carnot = note('a', 'Carnot Çevrimi', '', '2026-10-02T00:00:00Z');
  const older = note('b', 'carnot çevrimi', '', '2026-10-01T00:00:00Z');
  const source = note('c', 'Özet', 'Bkz. [[Carnot Çevrimi]] ve yine [[carnot çevrimi|Carnot]].');
  const mentioning = note('d', 'Isı', 'Carnot çevrimi en verimli olanıdır. Carnot çevrimi!');

  it('a title means its oldest note, as the database reads it', () => {
    expect(notesByLinkKey([carnot, older]).get('carnot cevrimi')?.id).toBe('b');
  });

  it('backlinks come with the lines the links stand on', () => {
    const backlinks = backlinksOf(older, [link('c', 'b', 'carnot cevrimi'), link('b', 'b', 'carnot cevrimi')], new Map([source, older].map((one) => [one.id, one])));
    expect(backlinks.map((one) => one.note.id)).toEqual(['c']);
    expect(backlinks[0]?.contexts.map((context) => context.match)).toEqual(['[[Carnot Çevrimi]]', '[[carnot çevrimi|Carnot]]']);
  });

  it('mentions: notes writing the title without a link, those that link it left out', () => {
    const found = mentionsOf(older, [older, source, mentioning], new Set(['c']));
    expect(found.map((one) => [one.note.id, one.count])).toEqual([['d', 2]]);
  });

  it('counts and orphans', () => {
    const links = [link('c', 'b', 'x'), link('d', 'b', 'x'), link('b', 'b', 'x')];
    expect(backlinkCounts(links).get('b')).toBe(2);
    expect([...orphanIds([carnot, older, source, mentioning], links)]).toEqual(['a']);
  });
});

describe('daily notes, tags and templates', () => {
  it('a daily note is named by its day in words, and knows the days around it', () => {
    const days = [note('x', '2026-10-28', '', undefined, { kind: 'daily', dailyDate: '2026-10-28' }), note('y', '2026-11-03', '', undefined, { kind: 'daily', dailyDate: '2026-11-03' })];
    expect(noteDisplayTitle(days[0]!)).toMatch(/28 Ekim 2026/);
    expect(neighbourDays(days, '2026-11-01')).toEqual({ previous: 'x', next: 'y' });
  });

  it('tags are tidied as the database keeps them', () => {
    expect(cleanTags(['#Formül', ' formül ', 'sınav   haftası', '', '##'])).toEqual(['Formül', 'sınav-haftası']);
  });

  it('every template gives a title and a body; none writes cloze braces the reader would take for something else', () => {
    for (const template of NOTE_TEMPLATES) {
      const context = { date: '2026-11-01', courseName: 'Fizik II', topicTitle: 'Gauss Yasası' };
      expect(template.title(context).length).toBeGreaterThan(0);
      expect(template.body(context)).not.toContain('{{');
    }
  });
});

describe('notesLinkingRow', () => {
  it('finds the notes whose text links a topic, with the line the link stands on', async () => {
    const { notesLinkingRow } = await import('./links');
    const TOPIC = 'd1c00000-0000-4000-8000-000000000001';
    const base: Omit<Note, 'id' | 'title' | 'body' | 'updatedAt'> = { origin: 'own', courseId: null, courseName: null, courseColor: null, topicId: null, topicTitle: null, topicWeek: null, taskId: null, taskTitle: null, projectId: null, projectTitle: null, projectColor: null, projectPageId: null, projectPageTitle: null, sourceMessageId: null, sourceThreadId: null, starredAt: null, kind: 'general', dailyDate: null, tags: [], properties: {}, archivedAt: null, createdAt: '2026-11-01T10:00:00Z' };
    const a = { ...base, id: 'a', title: 'A', body: `Bkz. [[topic:${TOPIC}|Gauss]] burada.`, updatedAt: '2026-11-01T10:00:00Z' };
    const b = { ...base, id: 'b', title: 'B', body: 'Başka', updatedAt: '2026-11-01T11:00:00Z' };
    const links = [
      { sourceId: 'a', kind: 'topic' as const, key: null, targetNoteId: null, targetRowId: TOPIC, heading: null, embed: false },
      { sourceId: 'b', kind: 'task' as const, key: null, targetNoteId: null, targetRowId: TOPIC, heading: null, embed: false },
    ];
    const found = notesLinkingRow('topic', TOPIC, links, new Map([a, b].map((note) => [note.id, note])));
    expect(found.map((row) => row.note.id)).toEqual(['a']);
    expect(found[0]?.contexts[0]?.before).toBe('Bkz. ');
  });
});
