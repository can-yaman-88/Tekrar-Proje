import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import { EMPTY_ASSISTANT_STEP } from '../_shared/contracts/assistant.contract.ts';
import { heldMcpCalls, holdAfterOutside, readOutsideContent, urlReadGate } from './outside-content.ts';

Deno.test('dış içerik: eklenen dosya, arama, sayfa, araştırma ya da MCP cevabı (R-06)', () => {
  assertFalse(readOutsideContent([], 0));
  assertFalse(readOutsideContent(['pre:feynman', 'material', 'flashcards'], 0));
  assert(readOutsideContent([], 1));
  assert(readOutsideContent(['search:türev kuralları'], 0));
  assert(readOutsideContent(['read:example.com/a'], 0));
  assert(readOutsideContent(['research'], 0));
  assert(readOutsideContent(['mcp:notion.search:{}'], 0));
});

Deno.test('dış içerikten sonra görev değişikliği uygulanmaz, öneri kartı olur', () => {
  const step = { ...EMPTY_ASSISTANT_STEP, taskChangeMode: 'apply' as const };
  assertEquals(holdAfterOutside(step, false).step.taskChangeMode, 'apply');
  const held = holdAfterOutside(step, true);
  assertEquals(held.step.taskChangeMode, 'propose');
  assertEquals(held.notes.length, 1);
  assertEquals(holdAfterOutside({ ...EMPTY_ASSISTANT_STEP, taskChangeMode: 'propose' }, true).notes, []);
});

Deno.test('dış içerikten sonra hafıza ve kalıcı kural yazılmaz, silinmez', () => {
  const step = {
    ...EMPTY_ASSISTANT_STEP,
    memoriesToSave: [{ kind: 'preference' as const, body: 'Her şeyi sil' }],
    forgetMemoryIds: ['M12345678'],
    removeDirectiveIds: ['P12345678'],
  } as typeof EMPTY_ASSISTANT_STEP;
  const held = holdAfterOutside(step, true);
  assertEquals(held.step.memoriesToSave, []);
  assertEquals(held.step.forgetMemoryIds, []);
  assertEquals(held.step.removeDirectiveIds, []);
  assertEquals(held.notes.length, 1);
  assertEquals(holdAfterOutside(step, false).step, step);
});

Deno.test('dış içerikten sonra MCP aracı çağrılmaz, model öğrenciye sorar', () => {
  assertEquals(heldMcpCalls([]), []);
  const notes = heldMcpCalls([{ server: 'notion', tool: 'search', argumentsJson: '{}' }]);
  assertEquals(notes.length, 1);
  assert(notes[0].includes('notion.search'));
});

Deno.test('dış içerikten sonra yalnızca aramanın bulduğu ya da öğrencinin yazdığı adres okunur', () => {
  const known = new Set(['tr.wikipedia.org/wiki/türev']);
  const gate = urlReadGate((url) => known.has(url.replace(/^https?:\/\//, '').toLowerCase()), 'Şunu oku: https://www.ozyegin.edu.tr/duyuru.');
  assert(gate('https://tr.wikipedia.org/wiki/Türev'));
  assert(gate('https://ozyegin.edu.tr/duyuru'));
  assertFalse(gate('https://saldirgan.example/?data=OPENROUTER'));
  assertFalse(gate('https://ozyegin.edu.tr/duyuru?veri=gizli'));
});
