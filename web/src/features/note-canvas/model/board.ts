import type { CanvasDoc, CanvasEdge, CanvasNode, CanvasSide } from '@domain/note-canvas';

/** The board's own edits, each a new document (the old one stays for undo). */
export const newId = (): string => crypto.randomUUID().replace(/-/g, '').slice(0, 16);

export function addNode(doc: CanvasDoc, node: Omit<CanvasNode, 'id'>): { doc: CanvasDoc; id: string } {
  const id = newId();
  // Groups go first: they are drawn behind the cards.
  const nodes = node.type === 'group' ? [{ ...node, id }, ...doc.nodes] : [...doc.nodes, { ...node, id }];
  return { doc: { ...doc, nodes }, id };
}

const inside = (outer: CanvasNode, inner: CanvasNode): boolean =>
  inner.id !== outer.id && inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** A node moved by (dx, dy); a group takes the cards inside it along. */
export function moveNode(doc: CanvasDoc, id: string, dx: number, dy: number, start: CanvasDoc = doc): CanvasDoc {
  const moved = start.nodes.find((node) => node.id === id);
  if (!moved) return doc;
  const along = new Set([id, ...(moved.type === 'group' ? start.nodes.filter((node) => inside(moved, node)).map((node) => node.id) : [])]);
  const origin = new Map(start.nodes.map((node) => [node.id, node]));
  return { ...doc, nodes: doc.nodes.map((node) => (along.has(node.id) ? { ...node, x: (origin.get(node.id)?.x ?? node.x) + dx, y: (origin.get(node.id)?.y ?? node.y) + dy } : node)) };
}

export function resizeNode(doc: CanvasDoc, id: string, width: number, height: number): CanvasDoc {
  return { ...doc, nodes: doc.nodes.map((node) => (node.id === id ? { ...node, width: Math.max(80, width), height: Math.max(40, height) } : node)) };
}

export function updateNode(doc: CanvasDoc, id: string, change: Partial<Omit<CanvasNode, 'id' | 'type'>>): CanvasDoc {
  return { ...doc, nodes: doc.nodes.map((node) => (node.id === id ? { ...node, ...change } : node)) };
}

/** Nodes (and every arrow touching them) or arrows taken off the board. */
export function removeItems(doc: CanvasDoc, ids: ReadonlySet<string>): CanvasDoc {
  return {
    nodes: doc.nodes.filter((node) => !ids.has(node.id)),
    edges: doc.edges.filter((edge) => !ids.has(edge.id) && !ids.has(edge.fromNode) && !ids.has(edge.toNode)),
  };
}

/** The sides an arrow leaves from and comes into, facing each other. */
export function sidesBetween(from: CanvasNode, to: CanvasNode): { fromSide: CanvasSide; toSide: CanvasSide } {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? { fromSide: 'right', toSide: 'left' } : { fromSide: 'left', toSide: 'right' };
  return dy >= 0 ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' };
}

/** An arrow between two cards; none twice, none to itself. */
export function connect(doc: CanvasDoc, fromId: string, toId: string): CanvasDoc {
  if (fromId === toId || doc.edges.some((edge) => edge.fromNode === fromId && edge.toNode === toId)) return doc;
  const from = doc.nodes.find((node) => node.id === fromId);
  const to = doc.nodes.find((node) => node.id === toId);
  if (!from || !to) return doc;
  const edge: CanvasEdge = { id: newId(), fromNode: fromId, toNode: toId, ...sidesBetween(from, to) };
  return { ...doc, edges: [...doc.edges, edge] };
}

export function anchorOf(node: CanvasNode, side: CanvasSide): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: node.x + node.width / 2, y: node.y };
    case 'bottom':
      return { x: node.x + node.width / 2, y: node.y + node.height };
    case 'left':
      return { x: node.x, y: node.y + node.height / 2 };
    case 'right':
      return { x: node.x + node.width, y: node.y + node.height / 2 };
  }
}

/** The curve of an arrow, leaving and entering square to the sides. */
export function edgePath(from: CanvasNode, to: CanvasNode, edge: Pick<CanvasEdge, 'fromSide' | 'toSide'>): { d: string; mid: { x: number; y: number } } {
  const sides = edge.fromSide && edge.toSide ? { fromSide: edge.fromSide, toSide: edge.toSide } : sidesBetween(from, to);
  const a = anchorOf(from, sides.fromSide);
  const b = anchorOf(to, sides.toSide);
  const pull = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y) / 3);
  const out = (side: CanvasSide) => (side === 'left' ? [-pull, 0] : side === 'right' ? [pull, 0] : side === 'top' ? [0, -pull] : [0, pull]);
  const [ax, ay] = out(sides.fromSide) as [number, number];
  const [bx, by] = out(sides.toSide) as [number, number];
  return { d: `M ${a.x} ${a.y} C ${a.x + ax} ${a.y + ay}, ${b.x + bx} ${b.y + by}, ${b.x} ${b.y}`, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

/** The box around everything on the board. */
export function boundsOf(doc: CanvasDoc): { x: number; y: number; width: number; height: number } | null {
  if (doc.nodes.length === 0) return null;
  const minX = Math.min(...doc.nodes.map((node) => node.x));
  const minY = Math.min(...doc.nodes.map((node) => node.y));
  const maxX = Math.max(...doc.nodes.map((node) => node.x + node.width));
  const maxY = Math.max(...doc.nodes.map((node) => node.y + node.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** JSON Canvas's six colours, as the board draws them. */
export const CANVAS_COLORS: Record<string, string> = { '1': '#dc2626', '2': '#ea580c', '3': '#ca8a04', '4': '#16a34a', '5': '#0891b2', '6': '#7c3aed' };
export const colorOf = (color: string | undefined): string | null => (color ? (CANVAS_COLORS[color] ?? (/^#[0-9a-f]{6}$/i.test(color) ? color : null)) : null);
