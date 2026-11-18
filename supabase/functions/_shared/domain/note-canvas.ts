// A whiteboard note (kind canvas): its body is a JSON Canvas document
// (jsoncanvas.org, Obsidian's format) — cards of Markdown, groups, links to the
// web, and arrows between them. Text cards are Markdown, so a card that reads
// `![[Carnot Çevrimi]]` shows that note and its [[links]] are links like any
// other (the database reads them out of the JSON). Read tolerantly: whatever
// does not fit is left out, never a reason to lose the board.

export type CanvasColor = '1' | '2' | '3' | '4' | '5' | '6';

export interface CanvasNode {
  id: string;
  type: 'text' | 'link' | 'group' | 'file';
  x: number;
  y: number;
  width: number;
  height: number;
  color?: CanvasColor | string;
  /** text: Markdown. */
  text?: string;
  /** link: an https address. */
  url?: string;
  /** group: its title. */
  label?: string;
  /** file: a path (kept as written; this app writes notes as text cards). */
  file?: string;
}

export type CanvasSide = 'top' | 'right' | 'bottom' | 'left';

export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: CanvasSide;
  toSide?: CanvasSide;
  color?: CanvasColor | string;
  label?: string;
}

export interface CanvasDoc {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export const EMPTY_CANVAS_DOC: CanvasDoc = { nodes: [], edges: [] };

const MAX_NODES = 500;
const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' ? value.slice(0, max) : undefined);
const SIDES: readonly CanvasSide[] = ['top', 'right', 'bottom', 'left'];

/** Whether a note's body is a whiteboard's JSON (its first character is a brace and it reads). */
export function isCanvasBody(body: string): boolean {
  const start = body.trimStart();
  if (!start.startsWith('{')) return false;
  try {
    const value: unknown = JSON.parse(start);
    return typeof value === 'object' && value !== null && Array.isArray((value as { nodes?: unknown }).nodes);
  } catch {
    return false;
  }
}

/** A board from its JSON; an empty board for anything that does not read. */
export function parseCanvas(body: string): CanvasDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(body || '{}');
  } catch {
    return { nodes: [], edges: [] };
  }
  if (typeof raw !== 'object' || raw === null) return { nodes: [], edges: [] };
  const value = raw as { nodes?: unknown; edges?: unknown };
  const nodes: CanvasNode[] = [];
  const ids = new Set<string>();
  for (const item of Array.isArray(value.nodes) ? value.nodes.slice(0, MAX_NODES) : []) {
    if (typeof item !== 'object' || item === null) continue;
    const node = item as Record<string, unknown>;
    const id = text(node.id, 64);
    const type = node.type;
    if (!id || ids.has(id) || (type !== 'text' && type !== 'link' && type !== 'group' && type !== 'file')) continue;
    ids.add(id);
    nodes.push({
      id,
      type,
      x: finite(node.x, 0),
      y: finite(node.y, 0),
      width: Math.max(40, finite(node.width, 260)),
      height: Math.max(30, finite(node.height, 140)),
      ...(text(node.color, 16) ? { color: text(node.color, 16) } : {}),
      ...(type === 'text' ? { text: text(node.text, 20_000) ?? '' } : {}),
      ...(type === 'link' ? { url: text(node.url, 2_000) ?? '' } : {}),
      ...(type === 'group' && text(node.label, 200) !== undefined ? { label: text(node.label, 200) } : {}),
      ...(type === 'file' ? { file: text(node.file, 500) ?? '' } : {}),
    });
  }
  const edges: CanvasEdge[] = [];
  for (const item of Array.isArray(value.edges) ? value.edges.slice(0, MAX_NODES * 2) : []) {
    if (typeof item !== 'object' || item === null) continue;
    const edge = item as Record<string, unknown>;
    const id = text(edge.id, 64);
    const fromNode = text(edge.fromNode, 64);
    const toNode = text(edge.toNode, 64);
    if (!id || !fromNode || !toNode || !ids.has(fromNode) || !ids.has(toNode) || fromNode === toNode) continue;
    edges.push({
      id,
      fromNode,
      toNode,
      ...(SIDES.includes(edge.fromSide as CanvasSide) ? { fromSide: edge.fromSide as CanvasSide } : {}),
      ...(SIDES.includes(edge.toSide as CanvasSide) ? { toSide: edge.toSide as CanvasSide } : {}),
      ...(text(edge.color, 16) ? { color: text(edge.color, 16) } : {}),
      ...(text(edge.label, 200) ? { label: text(edge.label, 200) } : {}),
    });
  }
  return { nodes, edges };
}

/** The board as JSON Canvas text, numbers rounded (what the note keeps). */
export function serializeCanvas(doc: CanvasDoc): string {
  const nodes = doc.nodes.map((node) => ({ ...node, x: Math.round(node.x), y: Math.round(node.y), width: Math.round(node.width), height: Math.round(node.height) }));
  return JSON.stringify({ nodes, edges: doc.edges });
}

/**
 * A board as words, for the assistant, search and previews: each group's
 * title and each card's text, top to bottom, left to right, with the arrows
 * between cards said as "A → B".
 */
export function canvasText(body: string): string {
  const doc = parseCanvas(body);
  const ordered = [...doc.nodes].sort((a, b) => a.y - b.y || a.x - b.x);
  const name = (id: string): string => {
    const node = doc.nodes.find((one) => one.id === id);
    const words = (node?.text ?? node?.label ?? node?.url ?? node?.file ?? '').replace(/\s+/g, ' ').trim();
    return words.length > 40 ? `${words.slice(0, 39)}…` : words || 'kart';
  };
  const parts = ordered.flatMap((node) => {
    if (node.type === 'group') return node.label ? [`## ${node.label}`] : [];
    if (node.type === 'text') return node.text?.trim() ? [node.text.trim()] : [];
    if (node.type === 'link') return node.url ? [node.url] : [];
    return node.file ? [node.file] : [];
  });
  const arrows = doc.edges.map((edge) => `- ${name(edge.fromNode)} → ${name(edge.toNode)}${edge.label ? ` (${edge.label})` : ''}`);
  return `${parts.join('\n\n')}${arrows.length ? `\n\nOklar:\n${arrows.join('\n')}` : ''}`.trim();
}
