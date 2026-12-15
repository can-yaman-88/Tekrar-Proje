// Security report R-13: where Google may send the student back, and PKCE.
import { assertEquals, assertMatch, assertThrows } from 'jsr:@std/assert@1';
import { HttpError } from '../_shared/errors.ts';
import { checkRedirect, consentUrl, pkcePair } from './gmail.ts';

const APP = 'https://tekrar.example.edu';

Deno.test('dönüş adresi yalnızca uygulamanın Gmail sayfası', () => {
  assertEquals(checkRedirect(`${APP}/mas`, APP), `${APP}/mas`);
  assertEquals(checkRedirect('http://localhost:5173/mas', null), 'http://localhost:5173/mas');
  assertThrows(() => checkRedirect('https://saldirgan.example/mas', APP), HttpError);
  assertThrows(() => checkRedirect(`${APP}/baska`, APP), HttpError);
  assertThrows(() => checkRedirect(`${APP}/mas?next=x`, APP), HttpError);
  assertThrows(() => checkRedirect('http://tekrar.example.edu/mas', null), HttpError);
  assertThrows(() => checkRedirect('kotu adres', APP), HttpError);
});

Deno.test('PKCE: doğrulayıcı ve S256 meydan okuması onay adresine gider', async () => {
  const pair = await pkcePair();
  assertMatch(pair.verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assertMatch(pair.challenge, /^[A-Za-z0-9_-]{43}$/);
  const url = new URL(consentUrl({ clientId: 'id', clientSecret: 's' }, `${APP}/mas`, 'durum', pair.challenge));
  assertEquals(url.searchParams.get('code_challenge'), pair.challenge);
  assertEquals(url.searchParams.get('code_challenge_method'), 'S256');
});
