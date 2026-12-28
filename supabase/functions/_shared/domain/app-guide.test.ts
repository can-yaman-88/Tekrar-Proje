import { assert, assertEquals } from 'jsr:@std/assert@1';
import { GUIDE_PAGES, guidePageFor, guideText } from './app-guide.ts';

Deno.test('every page has its own id', () => {
  assertEquals(new Set(GUIDE_PAGES.map((page) => page.id)).size, GUIDE_PAGES.length);
});

Deno.test('an address finds its page', () => {
  assertEquals(guidePageFor('/')?.id, 'today');
  assertEquals(guidePageFor('/tasks/abc')?.id, 'task');
  assertEquals(guidePageFor('/projects/day?date=2026-12-14')?.id, 'day');
  assertEquals(guidePageFor('/projects/abc')?.id, 'projects');
  assertEquals(guidePageFor('/mas/weekly')?.id, 'mas');
  assertEquals(guidePageFor('/cards/review')?.id, 'cards');
  assertEquals(guidePageFor('/settings#izlence')?.id, 'settings');
  assertEquals(guidePageFor('/nowhere'), null);
});

Deno.test('a hidden part leaves the guide and is named as off', () => {
  const text = guideText(['mas', 'cards']);
  assert(!text.includes('## MAS kokpiti'));
  assert(!text.includes('## Kartlar'));
  assert(text.includes('kapalı duran sayfalar: '));
  assert(guideText([]).includes('Bütün bölümler açık.'));
});

Deno.test('Aralıklı tekrar turned off is told in words: it has no page of its own', () => {
  assert(guideText(['spaced_review']).includes('Aralıklı tekrar kapalı'));
  assert(!guideText([]).includes('Aralıklı tekrar kapalı'));
});

Deno.test('a closed part without a page is named too, and never beside "Bütün bölümler açık"', () => {
  const text = guideText(['note_graph', 'gmail_radar', 'focus_timer']);
  assert(text.includes('kapalı duran parçalar: Bilgi grafiği ve beyaz tahta, Gmail radarı, Focus Timer bağlantısı.'));
  for (const module of ['note_graph', 'gmail_radar', 'focus_timer', 'spaced_review', 'cards']) {
    assert(!guideText([module]).includes('Bütün bölümler açık.'), module);
  }
});
