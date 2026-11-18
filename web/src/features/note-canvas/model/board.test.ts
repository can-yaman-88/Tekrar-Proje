import { describe, expect, it } from 'vitest';
import { addNode, connect, edgePath, moveNode, removeItems, sidesBetween } from './board';

describe('board edits', () => {
  it('a group takes its cards along; a card alone moves alone', () => {
    let doc = { nodes: [], edges: [] } as Parameters<typeof addNode>[0];
    const group = addNode(doc, { type: 'group', x: 0, y: 0, width: 500, height: 300, label: 'G' });
    doc = group.doc;
    const card = addNode(doc, { type: 'text', x: 50, y: 50, width: 100, height: 60, text: 'a' });
    doc = card.doc;
    const outside = addNode(doc, { type: 'text', x: 800, y: 0, width: 100, height: 60, text: 'b' });
    doc = outside.doc;
    expect(doc.nodes[0]?.type).toBe('group');
    const moved = moveNode(doc, group.id, 10, 20);
    expect(moved.nodes.find((node) => node.id === card.id)).toMatchObject({ x: 60, y: 70 });
    expect(moved.nodes.find((node) => node.id === outside.id)).toMatchObject({ x: 800, y: 0 });
  });

  it('arrows join two cards once, face each other, and go with a card', () => {
    let doc = { nodes: [], edges: [] } as Parameters<typeof addNode>[0];
    const a = addNode(doc, { type: 'text', x: 0, y: 0, width: 100, height: 60, text: 'a' });
    doc = a.doc;
    const b = addNode(doc, { type: 'text', x: 300, y: 10, width: 100, height: 60, text: 'b' });
    doc = connect(connect(connect(b.doc, a.id, b.id), a.id, b.id), a.id, a.id);
    expect(doc.edges).toHaveLength(1);
    expect(doc.edges[0]).toMatchObject({ fromSide: 'right', toSide: 'left' });
    expect(sidesBetween(doc.nodes[0]!, { ...doc.nodes[1]!, x: 0, y: 400 })).toEqual({ fromSide: 'bottom', toSide: 'top' });
    expect(edgePath(doc.nodes[0]!, doc.nodes[1]!, doc.edges[0]!).d.startsWith('M 100 30 C')).toBe(true);
    expect(removeItems(doc, new Set([a.id])).edges).toHaveLength(0);
  });
});
