import { ZodError } from 'zod';
import type { ApiErrorResponse } from './contracts/http.contract.ts';
import { withCors } from './cors.ts';
import { getEnv } from './env.ts';
import { errorMessage, HttpError, LlmError } from './errors.ts';
import { createServiceClient } from './supabase.ts';

/** Beside Access-Control-Allow-Origin, which cors.ts decides for each caller. */
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

/**
 * Compares a presented secret (a bearer key) with the expected one without an
 * early exit on the first differing character (security R-22).
 */
export function sameSecret(given: string | null | undefined, expected: string): boolean {
  if (!given || expected.length === 0 || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export interface Logger {
  info(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

export interface RequestContext {
  requestId: string;
  log: Logger;
  /** Ties a failure report to the student, once the caller is known. */
  identify(userId: string): void;
}

function createLogger(requestId: string, fn: string): Logger {
  const write = (level: 'info' | 'error', event: string, data?: Record<string, unknown>) =>
    console[level](JSON.stringify({ level, fn, requestId, event, ...data }));
  return {
    info: (event, data) => write('info', event, data),
    error: (event, data) => write('error', event, data),
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** How often a long response sends a byte while its body is still being worked out. */
const KEEP_ALIVE_MS = 10_000;

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

/** Work that goes on after the response is sent: kept alive by the runtime, where there is one to ask. */
export function runInBackground(work: Promise<unknown>): void {
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work);
}

/**
 * A JSON response for work that may outlast the gateway's 150 s request idle
 * timeout (a paid plan's wall clock is 400 s). The headers go at once and a
 * space every ten seconds — JSON allows leading whitespace — then the body.
 * The work is also handed to EdgeRuntime.waitUntil, so a student who closes
 * the tab does not take the worker, and the half-written answer, with them.
 *
 * The status is 200 from the start, so `work` must report its own failures in
 * its body; one it throws anyway becomes the error envelope, still under 200.
 */
export function keepAliveJsonResponse(work: () => Promise<unknown>, onError: (error: unknown) => unknown): Response {
  const encoder = new TextEncoder();
  const result = work().then(
    (body) => JSON.stringify(body),
    (error) => JSON.stringify(onError(error)),
  );
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(result);
  let timer: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(' '));
        } catch {
          clearInterval(timer); // the client went away; the work goes on
        }
      }, KEEP_ALIVE_MS);
      void result.then((json) => {
        clearInterval(timer);
        try {
          controller.enqueue(encoder.encode(json));
          controller.close();
        } catch {
          // Closed by the client: the row has the answer.
        }
      });
    },
    cancel() {
      clearInterval(timer);
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
}

/** Security R-14: a request body larger than this is refused before it is parsed. */
export const MAX_JSON_BODY_BYTES = 1024 * 1024;

/** The body as text, refusing past `maxBytes` (declared or actually sent). */
export async function readBodyText(req: Request, maxBytes: number): Promise<string> {
  const tooBig = () => new HttpError('bad_request', 'İstek gövdesi çok büyük.');
  const declared = Number(req.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await req.body?.cancel();
    throw tooBig();
  }
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooBig();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function readJson(req: Request, maxBytes: number = MAX_JSON_BODY_BYTES): Promise<unknown> {
  const text = await readBodyText(req, maxBytes);
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new HttpError('bad_request', 'Request body must be valid JSON.', { cause });
  }
}

function toHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  if (error instanceof LlmError) return error.toHttpError();
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    const where = issue?.path.join('.') || 'body';
    return new HttpError('bad_request', `Invalid ${where}: ${issue?.message ?? 'validation failed'}`, { cause: error });
  }
  return new HttpError('internal', 'Unexpected server error.', { cause: error });
}

/**
 * A server failure, written where it can be found again: app_error_reports,
 * next to the app's own reports. Best effort — a report that cannot be written
 * must never change the response the student gets.
 */
async function recordServerError(fn: string, requestId: string, error: HttpError, userId: string | null): Promise<void> {
  try {
    const service = createServiceClient(getEnv());
    await service.from('app_error_reports').insert({
      user_id: userId,
      source: 'edge',
      kind: `${fn}:${error.code}`.slice(0, 60),
      message: (errorMessage(error.cause ?? error) || error.message).slice(0, 1000),
      detail: { requestId, status: error.status },
    });
  } catch {
    // Logged above already; nothing more to do.
  }
}

/** Wraps a POST handler with CORS, request ids, structured logs and the error envelope. */
export function createHandler(
  fn: string,
  handler: (req: Request, ctx: RequestContext) => Promise<Response>,
): (req: Request) => Promise<Response> {
  const answer = async (req: Request): Promise<Response> => {
    const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID();
    const log = createLogger(requestId, fn);
    let userId: string | null = null;

    try {
      if (req.method !== 'POST') throw new HttpError('method_not_allowed', 'Use POST.');
      return await handler(req, { requestId, log, identify: (id) => (userId = id) });
    } catch (error) {
      const httpError = toHttpError(error);
      log.error('request_failed', {
        code: httpError.code,
        status: httpError.status,
        message: errorMessage(error),
        cause: httpError.cause === undefined ? undefined : errorMessage(httpError.cause),
      });
      if (httpError.status >= 500) await recordServerError(fn, requestId, httpError, userId);
      const body: ApiErrorResponse = {
        error: { code: httpError.code, message: httpError.message, requestId, reason: httpError.reason },
      };
      return jsonResponse(body, httpError.status);
    }
  };
  return async (req) => withCors(req, req.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await answer(req), CORS_HEADERS);
}
