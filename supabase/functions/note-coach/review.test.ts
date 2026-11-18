import { assert, assertEquals } from 'jsr:@std/assert@1';
import { buildReviewPrompt, cleanReview, maskRowLinks, unmaskRowLinks } from './review.ts';

const TOPIC = 'd1c00000-0000-4000-8000-000000000001';
const BODY = [
  '# Carnot',
  `Verim [[topic:${TOPIC}|Gauss]] gibi $\\eta = T_C/T_H$ olur.`,
  '',
  'Sıcaklık Kelvin cinsindendir; bkz. [[Entropi]].',
].join('\n');

Deno.test('row links travel as placeholders and come back whole; note links stay as written', () => {
  const { text, links } = maskRowLinks(BODY);
  assert(text.includes('[[L1|Gauss]]'));
  assert(text.includes('[[Entropi]]'));
  assertEquals(unmaskRowLinks('Yeni [[L1|Gauss Yasası]] metni', links), `Yeni [[topic:${TOPIC}|Gauss]] metni`);
});

Deno.test('the prompt marks each block, and remarks are tied back to them', () => {
  const built = buildReviewPrompt({ title: 'Carnot', kind: 'concept', body: BODY, topic: 'Carnot çevrimi', course: 'Termo', focus: null });
  assert(built.prompt.includes('[B2] Verim [[L1|Gauss]] gibi'));
  assertEquals(built.read, 3);
  const { items, summary } = cleanReview(
    {
      summary: 'Genel olarak iyi.',
      items: [
        { blockId: 'B2', verdict: 'wrong', comment: 'Verim 1 - T_C/T_H olmalı.', suggestion: 'Verim [[L1|Gauss]] gibi $\\eta = 1 - T_C/T_H$ olur.' },
        { blockId: 'B9', verdict: 'unclear', comment: 'Yok böyle blok.', suggestion: null },
        { blockId: '[B3]', verdict: 'missing', comment: 'Tersinirlik koşulu eksik.', suggestion: 'Carnot çevrimi tersinirdir.' },
        { blockId: 'B3', verdict: 'unclear', comment: 'Aynı metin.', suggestion: 'Sıcaklık Kelvin cinsindendir; bkz. [[Entropi]].' },
      ],
    },
    built,
  );
  assertEquals(summary, 'Genel olarak iyi.');
  assertEquals(items.map((item) => `${item.id}:${item.verdict}:${item.block.index}`), ['r1:wrong:1', 'r2:missing:2', 'r3:unclear:2']);
  assertEquals(items[0]?.suggestion, `Verim [[topic:${TOPIC}|Gauss]] gibi $\\eta = 1 - T_C/T_H$ olur.`);
  assertEquals(items[2]?.suggestion, null);
});
