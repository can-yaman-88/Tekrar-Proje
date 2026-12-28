import { assertEquals } from 'jsr:@std/assert@1';
import { liveUrl } from './run.ts';

Deno.test('liveUrl points the outside AI to the Dış Asistan log of its own chat, inside its record', () => {
  assertEquals(
    liveUrl({ TEKRAR_WEB_URL: 'https://tekrar.example/' }, 'a1b2c3d4-0000-4000-8000-000000000001', 'e1b2c3d4-0000-4000-8000-000000000002'),
    'https://tekrar.example/dis-asistan?konusma=a1b2c3d4-0000-4000-8000-000000000001&oturum=e1b2c3d4-0000-4000-8000-000000000002',
  );
});

Deno.test('liveUrl gives no link when the web address is not set', () => {
  assertEquals(liveUrl({}, 't1', 's1'), null);
});
