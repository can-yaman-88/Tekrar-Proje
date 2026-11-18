import type { LibraryPlaces } from '@entities/attachment';
import { foldNoteText, type Note, type NoteKind, type NoteLinkRow, notePlaceKey } from '@entities/note';
import { coursePath, notePath, topicPath } from '@shared/config';

/**
 * The knowledge graph: notes, and — when asked — the topics and courses they
 * link to or sit on, with the [[links]] between them. Built from what the
 * database already keeps (note_links); nothing is stored for it.
 */
export type GraphNodeKind = 'note' | 'topic' | 'course' | 'ghost';

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  /** The course it belongs to (a note's place, a topic's course) — or a project's note's project — for colour. */
  courseId: string | null;
  noteKind: NoteKind | null;
  tags: readonly string[];
  /** Links in and out: what sizes it. */
  degree: number;
}

export type GraphEdgeKind = 'link' | 'place' | 'structure';

export interface GraphEdge {
  source: string;
  target: string;
  /** link: a [[link]]; place: a note sits on this topic or course; structure: a topic of a course. */
  kind: GraphEdgeKind;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphOptions {
  /** Topics and courses as nodes of their own. */
  rows: boolean;
  /** Notes nothing ties in. */
  orphans: boolean;
  /** Links to notes not written yet. */
  ghosts: boolean;
  /** Only notes of these courses or projects (`project:<id>`; 'general': neither); empty for all. */
  courses: readonly string[];
  /** Only notes with one of these tags; empty for all. */
  tags: readonly string[];
  /** Only these kinds; empty for all. */
  kinds: readonly NoteKind[];
}

export const DEFAULT_GRAPH_OPTIONS: GraphOptions = { rows: true, orphans: true, ghosts: false, courses: [], tags: [], kinds: [] };

export function buildGraph(notes: readonly Note[], links: readonly NoteLinkRow[], places: Pick<LibraryPlaces, 'courses' | 'topics'> | undefined, options: GraphOptions): Graph {
  const wantedTags = new Set(options.tags.map(foldNoteText));
  const kept = notes.filter(
    (note) =>
      !note.archivedAt &&
      (options.courses.length === 0 || options.courses.includes(notePlaceKey(note))) &&
      (options.kinds.length === 0 || options.kinds.includes(note.kind)) &&
      (wantedTags.size === 0 || note.tags.some((tag) => wantedTags.has(foldNoteText(tag)))),
  );
  const noteIds = new Set(kept.map((note) => note.id));
  const topicById = new Map((places?.topics ?? []).map((topic) => [topic.id, topic]));
  const courseById = new Map((places?.courses ?? []).map((course) => [course.id, course]));

  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  const addEdge = (source: string, target: string, kind: GraphEdgeKind) => {
    if (source === target) return;
    const key = source < target ? `${source}|${target}` : `${target}|${source}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ source, target, kind });
  };
  const rowNode = (id: string, kind: 'topic' | 'course'): boolean => {
    if (nodes.has(id)) return true;
    if (kind === 'topic') {
      const topic = topicById.get(id);
      if (!topic) return false;
      nodes.set(id, { id, kind, label: topic.title, courseId: topic.courseId, noteKind: null, tags: [], degree: 0 });
      return true;
    }
    const course = courseById.get(id);
    if (!course) return false;
    nodes.set(id, { id, kind, label: course.code ? `${course.code} ${course.name}` : course.name, courseId: id, noteKind: null, tags: [], degree: 0 });
    return true;
  };

  for (const note of kept) nodes.set(note.id, { id: note.id, kind: 'note', label: note.title, courseId: note.courseId ?? note.projectId, noteKind: note.kind, tags: note.tags, degree: 0 });

  for (const link of links) {
    if (!noteIds.has(link.sourceId)) continue;
    if (link.kind === 'note') {
      if (link.targetNoteId && noteIds.has(link.targetNoteId)) addEdge(link.sourceId, link.targetNoteId, 'link');
      else if (!link.targetNoteId && options.ghosts && link.key) {
        const ghost = `ghost:${link.key}`;
        if (!nodes.has(ghost)) nodes.set(ghost, { id: ghost, kind: 'ghost', label: link.key, courseId: null, noteKind: null, tags: [], degree: 0 });
        addEdge(link.sourceId, ghost, 'link');
      }
    } else if (options.rows && (link.kind === 'topic' || link.kind === 'course') && link.targetRowId && rowNode(link.targetRowId, link.kind)) {
      addEdge(link.sourceId, link.targetRowId, 'link');
    }
  }
  if (options.rows) {
    for (const note of kept) {
      if (note.topicId && rowNode(note.topicId, 'topic')) addEdge(note.id, note.topicId, 'place');
      else if (note.courseId && rowNode(note.courseId, 'course')) addEdge(note.id, note.courseId, 'place');
    }
    for (const node of [...nodes.values()]) {
      if (node.kind === 'topic' && node.courseId && rowNode(node.courseId, 'course')) addEdge(node.id, node.courseId, 'structure');
    }
  }

  for (const edge of edges) {
    const a = nodes.get(edge.source);
    const b = nodes.get(edge.target);
    if (a) a.degree++;
    if (b) b.degree++;
  }
  if (!options.orphans) {
    for (const [id, node] of nodes) if (node.kind === 'note' && node.degree === 0) nodes.delete(id);
  }
  return { nodes: [...nodes.values()], edges: edges.filter((edge) => nodes.has(edge.source) && nodes.has(edge.target)) };
}

/** The part of a graph within `depth` steps of one node: the local graph beside a note. */
export function localGraph(graph: Graph, centerId: string, depth = 1): Graph {
  if (!graph.nodes.some((node) => node.id === centerId)) return { nodes: [], edges: [] };
  const near = new Set([centerId]);
  let frontier = new Set([centerId]);
  for (let step = 0; step < depth; step++) {
    const next = new Set<string>();
    for (const edge of graph.edges) {
      if (frontier.has(edge.source) && !near.has(edge.target)) next.add(edge.target);
      if (frontier.has(edge.target) && !near.has(edge.source)) next.add(edge.source);
    }
    for (const id of next) near.add(id);
    frontier = next;
  }
  return { nodes: graph.nodes.filter((node) => near.has(node.id)), edges: graph.edges.filter((edge) => near.has(edge.source) && near.has(edge.target)) };
}

/** Where a node of the graph opens. */
export const graphNodePath = (node: GraphNode): string => (node.kind === 'topic' ? topicPath(node.id) : node.kind === 'course' ? coursePath(node.id) : notePath(node.id));
