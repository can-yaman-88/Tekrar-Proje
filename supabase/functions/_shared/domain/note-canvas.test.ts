import { assert, assertEquals } from 'jsr:@std/assert@1';
import { canvasText, isCanvasBody, parseCanvas, serializeCanvas } from './note-canvas.ts';

const BOARD = JSON.stringify({
  nodes: [
    { id: 'g', type: 'group', x: -20, y: -60, width: 700, height: 400, label: 'Carnot' },
    { id: 'b', type: 'text', x: 300, y: 0, width: 200, height: 100, text: 'Verim $\\eta$' },
    { id: 'a', type: 'text', x: 0, y: 0, width: 200, height: 100, text: '![[Carnot Çevrimi]]' },
    { id: 'a', type: 'text', x: 0, y: 0, width: 1, height: 1, text: 'aynı id' },
    { id: 'x', type: 'nope' },
    { id: 'u', type: 'link', x: 0, y: 300, width: 200, height: 60, url: 'https://tr.wikipedia.org' },
  ],
  edges: [
    { id: 'e1', fromNode: 'a', toNode: 'b', label: 'verir', toSide: 'left' },
    { id: 'e2', fromNode: 'a', toNode: 'yok' },
  ],
});

Deno.test('a board reads tolerantly: unknown nodes, twins and loose arrows left out', () => {
  const doc = parseCanvas(BOARD);
  assertEquals(doc.nodes.map((node) => node.id), ['g', 'b', 'a', 'u']);
  assertEquals(doc.edges.map((edge) => edge.id), ['e1']);
  assertEquals(doc.nodes[2]?.width, 200);
  assert(isCanvasBody(BOARD));
  assertEquals(isCanvasBody('# başlık'), false);
  assertEquals(parseCanvas('bozuk').nodes, []);
  assertEquals(parseCanvas(serializeCanvas(doc)), doc);
});

Deno.test('a board as words: groups, cards top to bottom, then the arrows', () => {
  assertEquals(canvasText(BOARD), '## Carnot\n\n![[Carnot Çevrimi]]\n\nVerim $\\eta$\n\nhttps://tr.wikipedia.org\n\nOklar:\n- ![[Carnot Çevrimi]] → Verim $\\eta$ (verir)');
});
