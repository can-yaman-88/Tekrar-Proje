import { assertEquals } from 'jsr:@std/assert@1';
import {
  codeRanges,
  contextAround,
  foldTr,
  linkMention,
  linkTitle,
  noteLinkKey,
  noteLinkText,
  noteOutline,
  parseWikiLinks,
  readableNoteText,
  rowLinkText,
  unlinkedMentions,
  wikiLinkLabel,
} from './note-links.ts';

const TOPIC = 'd9f10000-0000-4000-8000-000000000001';

Deno.test('foldTr: case and Turkish letters, one character for one', () => {
  assertEquals(foldTr('İSTANBUL Işık Çğöşü'), 'istanbul isik cgosu');
  assertEquals(foldTr('Ünite 3 — Âlem').length, 'Ünite 3 — Âlem'.length);
});

Deno.test('linkTitle and noteLinkKey: the marks a link reads become spaces', () => {
  assertEquals(linkTitle('  Soru #3 [zor] | ek  '), 'Soru 3 zor ek');
  assertEquals(noteLinkKey('Carnot   ÇEVRİMİ'), 'carnot cevrimi');
  assertEquals(noteLinkKey('C# ^dil'), 'c dil');
});

Deno.test('parseWikiLinks: a note by title, with alias, heading and embed', () => {
  const text = 'Bkz. [[Carnot Çevrimi]], [[Entropi|düzensizlik]] ve ![[Formüller#Verim|verim]].';
  const links = parseWikiLinks(text);
  assertEquals(links.map((link) => [link.kind, link.target, link.key, link.heading, link.alias, link.embed]), [
    ['note', 'Carnot Çevrimi', 'carnot cevrimi', null, null, false],
    ['note', 'Entropi', 'entropi', null, 'düzensizlik', false],
    ['note', 'Formüller', 'formuller', 'Verim', 'verim', true],
  ]);
  const [first, , third] = links;
  assertEquals(text.slice(first!.from, first!.to), '[[Carnot Çevrimi]]');
  assertEquals(text.slice(third!.from, third!.to), '![[Formüller#Verim|verim]]');
});

Deno.test('parseWikiLinks: rows of the app by id, headings of the same note', () => {
  const links = parseWikiLinks(`[[topic:${TOPIC.toUpperCase()}|Gauss]] [[#Özet]] [[file:${TOPIC}]] [[görev:${TOPIC}]]`);
  assertEquals(links.map((link) => [link.kind, link.target, link.heading, link.alias]), [
    ['topic', TOPIC, null, 'Gauss'],
    ['heading', '', 'Özet', null],
    ['file', TOPIC, null, null],
    // An unknown kind is a note's title like any other.
    ['note', `görev:${TOPIC}`, null, null],
  ]);
});

Deno.test('parseWikiLinks: links inside code are text; empty links say nothing', () => {
  const text = [
    '[[Bir]] `[[İki]]` [[a `b` c]]',
    '```python',
    'x = [[Üç]]',
    '```',
    '~~~~',
    '[[Dört]]',
    '~~~',
    'still [[Beş]] (an open ~~~~ fence runs on: ~~~ is shorter)',
  ].join('\n');
  assertEquals(
    parseWikiLinks(text).map((link) => link.target),
    ['Bir', 'a c'],
  );
  assertEquals(parseWikiLinks('[[ ]] [[|x]] [[a\nb]]'), []);
  // An extra bracket stays outside: `[[[x]]]` links "x", as the database reads it.
  assertEquals(parseWikiLinks('[[[x]]]').map((link) => link.target), ['x']);
  assertEquals(parseWikiLinks('```\n[[Bir]]\n```\n[[İki]]').map((link) => link.target), ['İki']);
});

Deno.test('codeRanges: fenced blocks and inline spans', () => {
  const text = 'a `b` c\n```\nx\n```\nd';
  assertEquals(
    codeRanges(text).map(([from, to]) => text.slice(from, to)),
    ['`b`', '```\nx\n```'],
  );
});

Deno.test('noteLinkText and rowLinkText: what the editor writes', () => {
  assertEquals(noteLinkText('Soru #3'), '[[Soru 3]]');
  assertEquals(noteLinkText('Carnot', 'Carnot'), '[[Carnot]]');
  assertEquals(noteLinkText('Carnot', 'carnot verimi'), '[[Carnot|carnot verimi]]');
  assertEquals(rowLinkText('topic', TOPIC.toUpperCase(), 'Gauss [yasa] | 1'), `[[topic:${TOPIC}|Gauss yasa 1]]`);
  assertEquals(rowLinkText('exam', TOPIC, '  '), `[[exam:${TOPIC}|sınav]]`);
});

Deno.test('wikiLinkLabel and readableNoteText: rows read as names, no id reaches a reader', () => {
  assertEquals(wikiLinkLabel({ kind: 'note', target: 'Carnot', heading: 'Verim', alias: null }), 'Carnot › Verim');
  assertEquals(
    readableNoteText(`[[topic:${TOPIC}|Gauss]] ve [[exam:${TOPIC}]] için [[Carnot]] notuna bak. \`[[topic:${TOPIC}|kod]]\``),
    `Gauss ve sınav için [[Carnot]] notuna bak. \`[[topic:${TOPIC}|kod]]\``,
  );
});

Deno.test('unlinkedMentions: whole words, folded, outside links, code, formulas and addresses', () => {
  const text = 'Carnot çevrimi verimlidir. CARNOT\nÇEVRİMİ yine. Carnotçevrimi değil. [[Carnot Çevrimi]] `Carnot çevrimi` $Carnot çevrimi$ [Carnot çevrimi](https://x.y) https://x.y/Carnot-çevrimi';
  const found = unlinkedMentions(text, 'Carnot Çevrimi').map(({ from, to }) => text.slice(from, to));
  assertEquals(found, ['Carnot çevrimi', 'CARNOT\nÇEVRİMİ']);
  assertEquals(unlinkedMentions('ab ab', 'ab'), []);
  assertEquals(unlinkedMentions('Isı ve ısı', 'ISI').length, 2);
});

Deno.test('linkMention: the sentence reads the same', () => {
  const text = 'Önce carnot çevrimi, sonra Carnot Çevrimi.';
  const [first, second] = unlinkedMentions(text, 'Carnot Çevrimi');
  assertEquals(linkMention(text, first!, 'Carnot Çevrimi'), 'Önce [[Carnot Çevrimi|carnot çevrimi]], sonra Carnot Çevrimi.');
  assertEquals(linkMention(text, second!, 'Carnot Çevrimi'), 'Önce carnot çevrimi, sonra [[Carnot Çevrimi]].');
});

Deno.test('contextAround: the line around a place, cut at words', () => {
  const text = '## Başlık\n- Burada Carnot geçiyor ve devam ediyor\nsonraki satır';
  const at = text.indexOf('Carnot');
  assertEquals(contextAround(text, { from: at, to: at + 6 }), { before: 'Burada ', match: 'Carnot', after: ' geçiyor ve devam ediyor' });
  const long = `${'kelime '.repeat(20)}Carnot${' kelime'.repeat(20)}`;
  const cut = contextAround(long, { from: long.indexOf('Carnot'), to: long.indexOf('Carnot') + 6 }, 20);
  assertEquals(cut.before.startsWith('…'), true);
  assertEquals(cut.after.endsWith('…'), true);
});

Deno.test('noteOutline: headings in order, outside code', () => {
  const text = '# Başlık\nmetin\n## Alt $\\eta$ ##\n```\n# kod\n```\n   ### Üç\n####### yedi\n#yok';
  assertEquals(
    noteOutline(text).map((item) => [item.level, item.text, item.line]),
    [
      [1, 'Başlık', 1],
      [2, 'Alt $\\eta$', 3],
      [3, 'Üç', 7],
    ],
  );
});
