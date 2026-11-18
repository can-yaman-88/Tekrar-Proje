import { assertEquals } from 'jsr:@std/assert@1';
import { storedRequest } from './preview.ts';

Deno.test('storedRequest keeps a request that fits the column as it is', () => {
  assertEquals(storedRequest(null), null);
  assertEquals(storedRequest('cuma hafif olsun'), 'cuma hafif olsun');
  const exact = 'ş'.repeat(1000);
  assertEquals(storedRequest(exact), exact);
});

Deno.test('storedRequest cuts a long assistant request to 1000 characters, as Postgres counts them', () => {
  // Emoji are two UTF-16 units but one character to Postgres.
  const long = '🔥'.repeat(1500);
  const kept = storedRequest(long)!;
  assertEquals(Array.from(kept).length, 1000);
  assertEquals(kept.endsWith('🔥…'), true);
});
