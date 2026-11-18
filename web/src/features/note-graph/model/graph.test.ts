import type { Note, NoteLinkRow } from '@entities/note';
import { describe, expect, it } from 'vitest';
import { buildGraph, DEFAULT_GRAPH_OPTIONS, localGraph } from './graph';
import { createSimulation, settle } from './layout';

const note = (id: string, extra: Partial<Note> = {}): Note => ({
  id,
  title: id.toUpperCase(),
  body: '',
  origin: 'own',
  courseId: 'c1',
  courseName: 'Termo',
  courseColor: '#ff0000',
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
  archivedAt: null,
  properties: {},
  createdAt: '2026-10-01T10:00:00Z',
  updatedAt: '2026-10-01T10:00:00Z',
  ...extra,
});
const link = (sourceId: string, extra: Partial<NoteLinkRow>): NoteLinkRow => ({ sourceId, kind: 'note', key: null, targetNoteId: null, targetRowId: null, heading: null, embed: false, ...extra });
const places = { courses: [{ id: 'c1', name: 'Termo', code: 'ME211', color: null }], topics: [{ id: 't1', courseId: 'c1', title: 'Carnot', week: 2, position: 0 }] };

describe('buildGraph', () => {
  const notes = [note('a', { topicId: 't1', tags: ['formül'] }), note('b'), note('c', { courseId: null }), note('d', { archivedAt: '2026-10-02T00:00:00Z' })];
  const links = [link('a', { targetNoteId: 'b', key: 'b' }), link('b', { kind: 'topic', targetRowId: 't1' }), link('a', { key: 'yok' }), link('b', { targetNoteId: 'a', key: 'a' })];

  it('notes, their links, and the topics and courses they reach', () => {
    const graph = buildGraph(notes, links, places, DEFAULT_GRAPH_OPTIONS);
    expect(graph.nodes.map((node) => `${node.kind}:${node.id}`).sort()).toEqual(['course:c1', 'note:a', 'note:b', 'note:c', 'topic:t1']);
    expect(graph.edges.map((edge) => `${edge.source}-${edge.target}:${edge.kind}`).sort()).toEqual(['a-b:link', 'a-t1:place', 'b-c1:place', 'b-t1:link', 't1-c1:structure']);
  });

  it('filters: no rows, no orphans, ghosts, one tag', () => {
    const bare = buildGraph(notes, links, places, { ...DEFAULT_GRAPH_OPTIONS, rows: false, orphans: false, ghosts: true });
    expect(bare.nodes.map((node) => node.id).sort()).toEqual(['a', 'b', 'ghost:yok']);
    const tagged = buildGraph(notes, links, places, { ...DEFAULT_GRAPH_OPTIONS, rows: false, tags: ['FORMUL'] });
    expect(tagged.nodes.map((node) => node.id)).toEqual(['a']);
  });

  it('the local graph keeps what is within reach', () => {
    const graph = buildGraph(notes, links, places, DEFAULT_GRAPH_OPTIONS);
    expect(localGraph(graph, 'b', 1).nodes.map((node) => node.id).sort()).toEqual(['a', 'b', 'c1', 't1']);
    expect(localGraph(graph, 'c', 2).nodes.map((node) => node.id)).toEqual(['c']);
  });

  it('the layout settles: a link near its length, no two nodes on top of each other', () => {
    const graph = buildGraph(notes, links, places, { ...DEFAULT_GRAPH_OPTIONS, rows: false });
    const sim = createSimulation(graph.nodes, graph.edges);
    settle(sim);
    const at = (id: string) => sim.points.get(id)!;
    const distance = (x: string, y: string) => Math.hypot(at(x).x - at(y).x, at(x).y - at(y).y);
    expect(distance('a', 'b')).toBeGreaterThan(40);
    expect(distance('a', 'b')).toBeLessThan(110);
    expect(Math.min(distance('a', 'c'), distance('b', 'c'))).toBeGreaterThan(15);
    expect(sim.alpha).toBeLessThan(0.01);
  });
});
