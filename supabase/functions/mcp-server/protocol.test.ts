import { assertEquals, assertStrictEquals } from 'jsr:@std/assert@1';
import {
  isRequest,
  LATEST_PROTOCOL_VERSION,
  negotiateVersion,
  RPC_ERRORS,
  RpcError,
  rpcError,
  rpcResult,
  toolResult,
} from './protocol.ts';

Deno.test('a client gets the protocol version it asks for when it is one Tekrar speaks', () => {
  assertEquals(negotiateVersion('2025-06-18'), '2025-06-18');
  assertEquals(negotiateVersion('2024-11-05'), '2024-11-05');
});

Deno.test('any other version gets the newest', () => {
  assertEquals(negotiateVersion('2023-01-01'), LATEST_PROTOCOL_VERSION);
  assertEquals(negotiateVersion(undefined), LATEST_PROTOCOL_VERSION);
});

Deno.test('a notification is not a request', () => {
  assertStrictEquals(isRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }), false);
  assertStrictEquals(isRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }), true);
  assertStrictEquals(isRequest({ jsonrpc: '2.0', id: 1, result: {} }), false);
});

Deno.test('an RpcError keeps its code; anything else is an internal error without its message', () => {
  assertEquals(rpcError(3, new RpcError(RPC_ERRORS.methodNotFound, 'yok')).error, { code: RPC_ERRORS.methodNotFound, message: 'yok' });
  const hidden = rpcError(4, new Error('SELECT * FROM secrets'));
  assertEquals(hidden.error?.code, RPC_ERRORS.internal);
  assertStrictEquals(hidden.error?.message.includes('secrets'), false);
  assertEquals(rpcResult(5, { ok: true }), { jsonrpc: '2.0', id: 5, result: { ok: true } });
});

Deno.test('toolResult carries MCP image content blocks alongside text and structuredContent', () => {
  const res = toolResult(
    [
      { type: 'text', text: '[E1a2b3c4d] sayfa 1' },
      { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
    ],
    { structuredContent: { ok: true, returnedPages: [1] } },
  );
  assertEquals(res.isError, undefined);
  assertEquals(res.content.length, 2);
  assertEquals(res.content[0], { type: 'text', text: '[E1a2b3c4d] sayfa 1' });
  assertEquals(res.content[1], { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' });
  assertEquals(res.structuredContent, { ok: true, returnedPages: [1] });
});
