import { assert, assertFalse, assertThrows } from 'jsr:@std/assert@1';
import { HttpError } from './errors.ts';
import { assertOwnStoragePath, isOwnStoragePath } from './storage-path.ts';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';

Deno.test('öğrencinin kendi dosya yolu izlenir', () => {
  assert(isOwnStoragePath(A, `${A}/3f2b8c1e-0d4e-4f6a-9b7c-1a2b3c4d5e6f.pdf`));
  assert(isOwnStoragePath(A, `${A}/inputs/x.jpg`));
});

Deno.test('başkasının dosyasına ya da başka kovaya giden yol izlenmez (R-04)', () => {
  for (const path of [
    `${B}/x.pdf`,
    `${A}/../${B}/x.pdf`,
    `${A}/%2e%2e/${B}/x.pdf`,
    `${A}/../../attachments/${B}/x.pdf`,
    `${A}/./x.pdf`,
    `${A}//x.pdf`,
    `${A}/a\\..\\b.pdf`,
    `${A}/x.pdf\u0000`,
    `${A}/`,
    `${A}x/y.pdf`,
    `/${A}/x.pdf`,
    `${A}/..`,
  ]) {
    assertFalse(isOwnStoragePath(A, path), path);
  }
  assertFalse(isOwnStoragePath('', '/x.pdf'));
});

Deno.test('reddedilen yol dosya yokmuş gibi bulunamadı hatası verir', () => {
  const error = assertThrows(() => assertOwnStoragePath(A, `${A}/../${B}/x.pdf`), HttpError);
  assert(error.status === 404);
});
