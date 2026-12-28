// Security R-21: which sites a browser may let call the functions. The list
// must stop another website and must not cut off anyone who uses Tekrar today.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { allowedOrigin, OUTSIDE_AI_ORIGINS, withCors } from './cors.ts';
import { createHandler, jsonResponse, keepAliveJsonResponse } from './http.ts';

const SITE = 'https://tekrar.example';
const settings = { webUrl: `${SITE}/`, more: undefined };

Deno.test('the web app is let in, whatever its address was written with', () => {
  for (const webUrl of [SITE, `${SITE}/`, `${SITE}/bugun`]) assertEquals(allowedOrigin(SITE, { webUrl, more: undefined }), SITE);
});

Deno.test('another website is not, however alike it looks', () => {
  for (const other of [
    'https://kotu.example', 'http://tekrar.example', 'https://tekrar.example.kotu.example', 'https://alt.tekrar.example', 'https://tekrar.example:8443', 'null',
    'http://localhost.kotu.example', 'https://kotu.example/?http://localhost:5173',
  ]) assertEquals(allowedOrigin(other, settings), null, other);
});

Deno.test('more sites can be named, and an address written wrong opens nothing', () => {
  const more = { ...settings, more: 'https://ikinci.example/giris, bozuk adres ,*,https://ucuncu.example' };
  assertEquals(allowedOrigin('https://ikinci.example', more), 'https://ikinci.example');
  assertEquals(allowedOrigin('https://ucuncu.example', more), 'https://ucuncu.example');
  assertEquals(allowedOrigin('https://kotu.example', more), null);
});

Deno.test('the developer\'s own machine keeps working', () => {
  for (const own of ['http://localhost:5173', 'http://127.0.0.1:4173', 'http://localhost']) assertEquals(allowedOrigin(own, settings), own);
});

Deno.test('a deployment that names no site answers every site, as before', () => {
  assertEquals(allowedOrigin('https://herhangi.example', { webUrl: undefined, more: undefined }), '*');
  assertEquals(allowedOrigin(null, { webUrl: undefined, more: '' }), '*');
});

Deno.test('the outside AIs\' web apps are let in where the function names them, and only there', () => {
  assertEquals(allowedOrigin('https://claude.ai', settings, OUTSIDE_AI_ORIGINS), 'https://claude.ai');
  assertEquals(allowedOrigin('https://claude.ai', settings), null);
});

/** One function behind createHandler, called with the deployment's address set. */
async function call(init: RequestInit & { origin?: string }, respond: () => Response = () => jsonResponse({ ok: true })): Promise<Response> {
  const before = Deno.env.get('TEKRAR_WEB_URL');
  Deno.env.set('TEKRAR_WEB_URL', SITE);
  try {
    const { origin, ...rest } = init;
    const headers = { ...(origin ? { origin } : {}), ...(rest.headers as Record<string, string> | undefined) };
    return await createHandler('deneme', () => Promise.resolve(respond()))(new Request('https://x.example/functions/v1/deneme', { ...rest, headers }));
  } finally {
    if (before === undefined) Deno.env.delete('TEKRAR_WEB_URL');
    else Deno.env.set('TEKRAR_WEB_URL', before);
  }
}

Deno.test('a preflight lets the site through and gives another site nothing', async () => {
  const ours = await call({ method: 'OPTIONS', origin: SITE });
  assertEquals([ours.status, ours.headers.get('access-control-allow-origin')], [204, SITE]);
  assert(ours.headers.get('access-control-allow-headers')?.includes('authorization'));
  const other = await call({ method: 'OPTIONS', origin: 'https://kotu.example' });
  assertEquals(other.headers.get('access-control-allow-origin'), null);
  assertEquals(other.headers.get('vary'), 'Origin');
});

Deno.test('the phone app, the timer, the worker and cron send no Origin: they are answered as ever', async () => {
  const response = await call({ method: 'POST', body: '{}' });
  assertEquals([response.status, await response.json()], [200, { ok: true }]);
});

Deno.test('a caller with an Origin of its own kind (an app in a web view) still gets its answer', async () => {
  const response = await call({ method: 'POST', body: '{}', origin: 'capacitor://localhost' });
  assertEquals([response.status, await response.json()], [200, { ok: true }]);
});

Deno.test('an error and a long, kept-alive answer carry the header too, or the site could not read them', async () => {
  const failed = await call({ method: 'GET', origin: SITE });
  assertEquals([failed.status, failed.headers.get('access-control-allow-origin')], [405, SITE]);
  const long = await call({ method: 'POST', body: '{}', origin: SITE }, () => keepAliveJsonResponse(() => Promise.resolve({ ok: 1 }), () => ({})));
  assertEquals(long.headers.get('access-control-allow-origin'), SITE);
  assertEquals(await long.json(), { ok: 1 });
});

Deno.test('withCors keeps the response\'s own headers', () => {
  const response = withCors(new Request('https://x.example'), new Response('x', { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } }), { 'Access-Control-Allow-Methods': 'POST' });
  assertEquals([response.status, response.headers.get('www-authenticate')], [401, 'Bearer']);
});

Deno.test('every function answers through this list; none names its own', async () => {
  const functions = new URL('../', import.meta.url);
  const wrong: string[] = [];
  for await (const entry of Deno.readDir(functions)) {
    if (!entry.isDirectory || entry.name.startsWith('_')) continue;
    const index = await Deno.readTextFile(new URL(`${entry.name}/index.ts`, functions)).catch(() => null);
    if (index === null) continue;
    if (!/createHandler\(|withCors\(/.test(index)) wrong.push(`${entry.name}: neither createHandler nor withCors`);
    for await (const file of Deno.readDir(new URL(`${entry.name}/`, functions))) {
      if (!file.name.endsWith('.ts') || file.name.endsWith('.test.ts')) continue;
      const text = await Deno.readTextFile(new URL(`${entry.name}/${file.name}`, functions));
      if (/Access-Control-Allow-Origin/i.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ''))) wrong.push(`${entry.name}/${file.name} sets the header itself`);
    }
  }
  assertEquals(wrong, []);
});
