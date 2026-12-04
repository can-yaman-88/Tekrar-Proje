// The Model Context Protocol, as much of it as Tekrar speaks: JSON-RPC 2.0
// over Streamable HTTP. A POST carries one message (or, from older clients, a
// batch); a request is answered in the POST's own response — JSON, or for a
// tool call that may take a while an SSE stream that keeps the connection
// warm with comments and ends with the one response. The server never starts
// a stream of its own (GET is 405) and never asks the client anything.
import { z } from 'zod';

/** Newest first. A client asking for one of these gets it; any other gets the newest. */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

export function negotiateVersion(requested: unknown): string {
  return typeof requested === 'string' && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
    ? requested
    : LATEST_PROTOCOL_VERSION;
}

export const JsonRpcIdSchema = z.union([z.string(), z.number()]);
export type JsonRpcId = z.infer<typeof JsonRpcIdSchema>;

export const JsonRpcMessageSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: JsonRpcIdSchema.optional(),
  method: z.string().min(1).optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});
export type JsonRpcMessage = z.infer<typeof JsonRpcMessageSchema>;

/** A request expects a response; a notification (no id) and a client's own response do not. */
export const isRequest = (message: JsonRpcMessage): message is JsonRpcMessage & { id: JsonRpcId; method: string } =>
  message.id !== undefined && typeof message.method === 'string';

export const RPC_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** MCP: a resource that does not exist. */
  resourceNotFound: -32002,
} as const;

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

export interface RpcResponse {
  jsonrpc: '2.0';
  id: JsonRpcId | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export const rpcResult = (id: JsonRpcId, result: unknown): RpcResponse => ({ jsonrpc: '2.0', id, result });

export function rpcError(id: JsonRpcId | null, error: unknown): RpcResponse {
  if (error instanceof RpcError) {
    return { jsonrpc: '2.0', id, error: { code: error.code, message: error.message, ...(error.data === undefined ? {} : { data: error.data }) } };
  }
  return { jsonrpc: '2.0', id, error: { code: RPC_ERRORS.internal, message: 'Sunucuda beklenmeyen bir sorun çıktı.' } };
}

/** Headers every MCP response carries, CORS included (browser-based clients and inspectors). */
export const MCP_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id, x-client-info, apikey',
  'Access-Control-Expose-Headers': 'mcp-session-id, mcp-protocol-version, www-authenticate',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
};

export function jsonBody(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...MCP_CORS_HEADERS, 'Content-Type': 'application/json', ...headers },
  });
}

/** Whether the client takes an SSE stream for this POST (the spec has it list both). */
export const acceptsEventStream = (req: Request): boolean => (req.headers.get('accept') ?? '').includes('text/event-stream');

/** How often an open stream says it is still there, under the gateway's idle limit. */
const STREAM_PING_MS = 8_000;

/**
 * The response to a slow request as an SSE stream: headers at once, a
 * comment every few seconds (which every SSE reader skips), then the one
 * message and the end. A client that goes away does not take the work with
 * it: the runtime is asked to finish it.
 */
export function streamedResponse(work: Promise<RpcResponse>, headers: Record<string, string>, keepAlive: (promise: Promise<unknown>) => void): Response {
  const encoder = new TextEncoder();
  keepAlive(work);
  let timer: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(': tekrar\n\n'));
      timer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': ping\n\n'));
        } catch {
          clearInterval(timer);
        }
      }, STREAM_PING_MS);
      void work.then((message) => {
        clearInterval(timer);
        try {
          controller.enqueue(encoder.encode(`event: message\ndata: ${JSON.stringify(message)}\n\n`));
          controller.close();
        } catch {
          // The client left; the work is done anyway.
        }
      });
    },
    cancel() {
      clearInterval(timer);
    },
  });
  return new Response(body, {
    status: 200,
    headers: { ...MCP_CORS_HEADERS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', ...headers },
  });
}

export type ToolContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

/** A tool's answer: Markdown text (and optional images) plus structuredContent (K6/K10). */
export interface ToolResult {
  content: ToolContentBlock[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

export const textResult = (
  text: string,
  isError = false,
  structuredContent?: Record<string, unknown>,
): ToolResult => ({
  content: [{ type: 'text', text }],
  ...(isError ? { isError: true } : {}),
  ...(structuredContent ? { structuredContent } : {}),
});

export const toolResult = (
  content: ToolContentBlock[],
  options?: { isError?: boolean; structuredContent?: Record<string, unknown> },
): ToolResult => ({
  content,
  ...(options?.isError ? { isError: true } : {}),
  ...(options?.structuredContent ? { structuredContent: options.structuredContent } : {}),
});
