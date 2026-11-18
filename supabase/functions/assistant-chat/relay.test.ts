import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import {
  invocationDeadline,
  jwtCovers,
  jwtExpiresAt,
  noteRequestArrival,
  type RelayLink,
  resetProvenWallClock,
  retiresAt,
  WALL_CLOCK_MARGIN_MS,
  wallClockMs,
  workerRetired,
} from './relay.ts';
import { readSavedTurn } from './turn.ts';

const FREE = { EDGE_WALL_CLOCK_MS: 150_000, EDGE_RUNTIME_POLICY: 'per_worker' as const };

/** A JWT with this payload; the signature is not read (the gateway checked it). */
const jwt = (payload: Record<string, unknown>) =>
  `Bearer x.${btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(payload))))
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')}.sig`;

const link = (authorization: string): RelayLink => ({ authorization, apikey: 'anon', url: 'http://x', from: null });

Deno.test('işçinin saati işçiyle başlar: sıcak bir işçiye düşen istek kalan süresini alır', () => {
  const workerStart = 1_000_000;
  // A fresh worker: the request gets the whole clock, less the margin.
  assertEquals(invocationDeadline(FREE, workerStart, workerStart), workerStart + 150_000 - WALL_CLOCK_MARGIN_MS);
  // A request 60 s into the worker's life: the worker still ends when it ends.
  assertEquals(invocationDeadline(FREE, workerStart + 60_000, workerStart), workerStart + 150_000 - WALL_CLOCK_MARGIN_MS);
  // One worker per request: the request's own clock.
  assertEquals(
    invocationDeadline({ ...FREE, EDGE_RUNTIME_POLICY: 'oneshot' }, workerStart + 60_000, workerStart),
    workerStart + 60_000 + 150_000 - WALL_CLOCK_MARGIN_MS,
  );
});

Deno.test('işçi ömrünün yarısında emekli olur: ondan sonra gönderilen devir taze bir işçiye düşer', () => {
  const start = 5_000_000;
  assertFalse(workerRetired(FREE, start + 30_000, start));
  assert(workerRetired(FREE, start + 77_000, start));
  assert(workerRetired({ ...FREE, EDGE_RUNTIME_POLICY: 'oneshot' }, start, start), 'her istek kendi işçisinde');
  assert(retiresAt(FREE, start) > start + 75_000);
});

Deno.test('JWT süresi okunur; sonraki adımı karşılamayan bir JWT ile devredilmez', () => {
  const now = 1_700_000_000_000;
  const expires = now + 10 * 60_000;
  assertEquals(jwtExpiresAt(jwt({ exp: expires / 1000, sub: 'u' })), expires);
  assertEquals(jwtExpiresAt('Bearer not-a-jwt'), null);
  assertEquals(jwtExpiresAt(null), null);
  assert(jwtCovers(link(jwt({ exp: expires / 1000 })), 120_000, now));
  assertFalse(jwtCovers(link(jwt({ exp: (now + 100_000) / 1000 })), 120_000, now));
  // Türkçe karakterli bir payload da okunur (base64url, dolgusuz).
  assertEquals(jwtExpiresAt(jwt({ exp: expires / 1000, name: 'çğış' }).replace('Bearer ', '')), expires);
});

Deno.test('devir kaydı yalnızca bu sürümün biçimindeyse okunur', () => {
  assertEquals(readSavedTurn(null), null);
  assertEquals(readSavedTurn({ v: 2, input: {}, progress: { phase: 'decide', results: [] } }), null);
  assertEquals(readSavedTurn({ v: 1, input: {}, progress: { phase: 'nowhere', results: [] } }), null);
  const saved = { v: 1, input: { answerId: 'a' }, progress: { phase: 'synthesis', results: ['x'] } };
  assertEquals(readSavedTurn(saved), saved as never);
});

Deno.test('yapılandırılandan uzun yaşayan işçi bunu ilk geç istekte öğrenir (ücretli plan, 150000 ayarı)', () => {
  resetProvenWallClock();
  try {
    const start = 9_000_000;
    // Early requests say nothing: a young worker takes them on any plan.
    noteRequestArrival(FREE, false, start + 30_000, start);
    assertEquals(wallClockMs(FREE), 150_000);
    noteRequestArrival(FREE, false, start + 78_000, start);
    assertEquals(wallClockMs(FREE), 150_000, 'emekliliğin hemen ardından gelen istek pay içinde');
    // A request at 100 s: a 150 s worker would have retired at 75 s, so this one lives longer.
    noteRequestArrival(FREE, false, start + 100_000, start);
    assertEquals(wallClockMs(FREE), 400_000);
    assertEquals(invocationDeadline(FREE, start + 100_000, start), start + 400_000 - WALL_CLOCK_MARGIN_MS);
    assertFalse(workerRetired(FREE, start + 100_000, start), 'artık emekli sayılmaz');
  } finally {
    resetProvenWallClock();
  }
});

Deno.test('işçi kendi devrini emeklilikten sonra geri alırsa saat hemen düzeltilir', () => {
  resetProvenWallClock();
  try {
    const start = 9_000_000;
    noteRequestArrival(FREE, true, start + 77_000, start);
    assertEquals(wallClockMs(FREE), 400_000);
  } finally {
    resetProvenWallClock();
  }
});
