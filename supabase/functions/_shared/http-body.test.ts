// Security report R-14: a request body has a ceiling, declared or not.
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { HttpError } from './errors.ts';
import { readBodyText, readJson } from './http.ts';

Deno.test('R-14: küçük gövde okunur', async () => {
  assertEquals(await readJson(new Request('https://x/', { method: 'POST', body: '{"a":1}' })), { a: 1 });
});

Deno.test('R-14: beyan edilen büyük gövde okunmadan reddedilir', async () => {
  const req = new Request('https://x/', { method: 'POST', body: 'x'.repeat(10), headers: { 'content-length': '5000000' } });
  await assertRejects(() => readBodyText(req, 1000), HttpError, 'çok büyük');
});

Deno.test('R-14: beyan etmeden akan büyük gövde de durdurulur', async () => {
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(600));
    },
  });
  const req = new Request('https://x/', { method: 'POST', body: stream });
  await assertRejects(() => readBodyText(req, 1000), HttpError, 'çok büyük');
});

Deno.test('R-22: sameSecret yalnızca birebir aynı anahtarı kabul eder', async () => {
  const { sameSecret } = await import('./http.ts');
  assertEquals(sameSecret('gizli-anahtar', 'gizli-anahtar'), true);
  assertEquals(sameSecret('gizli-anahtaR', 'gizli-anahtar'), false);
  assertEquals(sameSecret('gizli', 'gizli-anahtar'), false);
  assertEquals(sameSecret(undefined, 'gizli-anahtar'), false);
  assertEquals(sameSecret('', ''), false);
});
