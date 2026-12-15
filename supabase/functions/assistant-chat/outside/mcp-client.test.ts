import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { callResultText, describeArguments, McpError, parseArguments, sseEvents, toCatalog, withMcpSession } from './mcp-client.ts';

interface Rpc {
  jsonrpc: string;
  id?: number;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  { name: 'search', description: 'Notlarda ara', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { name: 'bad name!', description: 'geçersiz ad' },
];

/** What a tiny MCP server answers, whichever transport carries it. */
function answer(message: Rpc): unknown {
  switch (message.method) {
    case 'initialize':
      return { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'notlar' } };
    case 'tools/list':
      return message.params?.cursor ? { tools: [TOOLS[1]] } : { tools: [TOOLS[0]], nextCursor: 'p2' };
    case 'tools/call':
      return { content: [{ type: 'text', text: `bulundu: ${(message.params?.arguments as { query: string }).query}` }], isError: false };
    default:
      return {};
  }
}

const sse = (events: string[]): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      for (const event of events) controller.enqueue(new TextEncoder().encode(event));
      controller.close();
    },
  });

Deno.test('streamable HTTP: oturum açılır, araçlar sayfa sayfa okunur, çağrı SSE ile cevaplanır', async () => {
  const seen: { method: string; session: string | null; auth: string | null }[] = [];
  const fake: typeof fetch = (input, init) => Promise.resolve(streamable(input, init));
  const streamable = (input: RequestInfo | URL, init?: RequestInit): Response => {
    const headers = new Headers(init?.headers);
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    const message = JSON.parse(String(init?.body)) as Rpc;
    seen.push({ method: message.method, session: headers.get('mcp-session-id'), auth: headers.get('authorization') });
    assertEquals(String(input), 'https://mcp.example.com/mcp');
    if (message.id === undefined) return new Response(null, { status: 202 });
    const body = { jsonrpc: '2.0', id: message.id, result: answer(message) };
    if (message.method === 'tools/call') {
      return new Response(
        sse([`event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n`, `event: message\ndata: ${JSON.stringify(body)}\n\n`]),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }
    return Response.json(body, { headers: message.method === 'initialize' ? { 'mcp-session-id': 'oturum-1' } : {} });
  };
  const result = await withMcpSession(
    { url: 'https://mcp.example.com/mcp', transport: 'streamable_http', token: 'gizli-token', timeoutMs: 2_000, fetchImpl: fake, resolveHost: false },
    async (session) => {
      const tools = await session.listTools();
      assertEquals(tools.map((tool) => tool.name), ['search'], 'geçersiz adlı araç düşer');
      assertEquals(session.serverName, 'notlar');
      return await session.callTool('search', { query: 'Carnot' });
    },
  );
  assertEquals(result, { text: 'bulundu: Carnot', isError: false, truncated: false });
  assertEquals(seen.map((call) => call.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/list', 'tools/call']);
  assertEquals(seen[0]!.session, null);
  assert(seen.slice(1).every((call) => call.session === 'oturum-1'));
  assert(seen.every((call) => call.auth === 'Bearer gizli-token'));
});

Deno.test('eski SSE taşıması: uç nokta akıştan okunur, cevaplar akıştan gelir', async () => {
  let push: ((text: string) => void) | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
      push('event: endpoint\ndata: /messages?session=abc\n\n');
    },
  });
  const fake: typeof fetch = (input, init) => Promise.resolve(legacy(input, init));
  const legacy = (input: RequestInfo | URL, init?: RequestInit): Response => {
    if (init?.method === 'GET') return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    assertEquals(String(input), 'https://mcp.example.com/messages?session=abc');
    const message = JSON.parse(String(init?.body)) as Rpc;
    if (message.id !== undefined) {
      queueMicrotask(() => push!(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: answer(message) })}\n\n`));
    }
    return new Response(null, { status: 202 });
  };
  const tools = await withMcpSession(
    { url: 'https://mcp.example.com/sse', transport: 'sse', token: null, timeoutMs: 2_000, fetchImpl: fake, resolveHost: false },
    (session) => session.listTools(),
  );
  assertEquals(tools.map((tool) => tool.name), ['search']);
});

Deno.test('SSE uç noktası başka bir adrese gönderirse durdurulur', async () => {
  const fake: typeof fetch = () =>
    Promise.resolve(
      new Response(sse(['event: endpoint\ndata: https://baska.example.org/messages\n\n']), { headers: { 'content-type': 'text/event-stream' } }),
    );
  await assertRejects(
    () => withMcpSession({ url: 'https://mcp.example.com/sse', transport: 'sse', token: 't', timeoutMs: 1_000, fetchImpl: fake, resolveHost: false }, (s) => s.listTools()),
    McpError,
    'başka bir adrese',
  );
});

Deno.test('yetki hatası öğrencinin anlayacağı dille söylenir; http adres reddedilir', async () => {
  const fake: typeof fetch = () => Promise.resolve(new Response('no', { status: 401 }));
  await assertRejects(
    () => withMcpSession({ url: 'https://mcp.example.com/mcp', transport: 'streamable_http', token: null, timeoutMs: 1_000, fetchImpl: fake, resolveHost: false }, (s) => s.listTools()),
    McpError,
    'token',
  );
  await assertRejects(
    () => withMcpSession({ url: 'http://mcp.example.com/mcp', transport: 'streamable_http', token: null, timeoutMs: 1_000, fetchImpl: fake, resolveHost: false }, (s) => s.listTools()),
    McpError,
    'https',
  );
});

Deno.test('araç cevabı metne, argümanlar tek satıra; eksik argüman çağrılmadan reddedilir', async () => {
  assertEquals(
    callResultText({ content: [{ type: 'text', text: 'a' }, { type: 'image', data: 'x' }, { type: 'resource', resource: { uri: 'u', text: 'r' } }] }).text,
    'a\n[görsel]\nr',
  );
  assertEquals(callResultText({ content: [], structuredContent: { n: 1 } }).text, '{"n":1}');
  assertEquals(callResultText({ isError: true, content: [{ type: 'text', text: 'x'.repeat(9000) }] }).truncated, true);
  const schema = { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer' }, mode: { type: 'string', enum: ['a', 'b'] } }, required: ['query'] };
  assertEquals(describeArguments(schema), 'query: string*, limit: integer, mode: string (a/b)');
  assertEquals(parseArguments('{"query":"x"}', schema), { query: 'x' });
  try {
    parseArguments('{"limit":3}', schema);
    throw new Error('should have thrown');
  } catch (error) {
    assert(error instanceof McpError && error.message.includes('query'));
  }
  const events: string[] = [];
  for await (const event of sseEvents(sse([': yorum\n', 'data: bir\ndata: iki\n\n', 'event: x\r\ndata: üç\r\n\r\n']))) events.push(`${event.event}:${event.data}`);
  assertEquals(events, ['message:bir\niki', 'x:üç']);
  const big = toCatalog(Array.from({ length: 150 }, (_, i) => ({ name: `t${i}`, description: 'd'.repeat(2000), inputSchema: {} })));
  assert(big.length <= 100 && new TextEncoder().encode(JSON.stringify(big)).byteLength <= 120_000);
});

Deno.test('R-20: sınırsız JSON cevabı belleğe alınmadan durdurulur', async () => {
  let pulled = 0;
  const endless = (): ReadableStream<Uint8Array> =>
    new ReadableStream({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new TextEncoder().encode('{"jsonrpc":"2.0","id":1,"result":{"x":"' + 'a'.repeat(64 * 1024)));
      },
    });
  const fake: typeof fetch = (_input, init) => {
    if (init?.method === 'DELETE') return Promise.resolve(new Response(null, { status: 204 }));
    return Promise.resolve(new Response(endless(), { headers: { 'content-type': 'application/json' } }));
  };
  await assertRejects(
    () =>
      withMcpSession(
        { url: 'https://mcp.example.com/mcp', transport: 'streamable_http', token: null, timeoutMs: 5_000, fetchImpl: fake, resolveHost: false },
        (session) => session.listTools(),
      ),
    McpError,
    'çok büyük',
  );
  assert(pulled < 100, `okunan parça sayısı sınırlı kalmalı (${pulled})`);
});
