// Structured error contract (K6) and per-item results (K7) for all MCP tools.
// Every tool answer carries both backward-compatible Turkish text (content[0].text)
// and machine-readable structuredContent ({ ok: true, ... } or { ok: false, error }).
import { ZodError } from 'zod';
import { HttpError, LlmError, ModuleClosedError } from '../_shared/errors.ts';

export const MCP_ERROR_CODES = [
  'INVALID_PARAMS',
  'WRITE_DISABLED',
  'MODULE_CLOSED',
  'NOT_FOUND',
  'TASK_IS_GROUP',
  'DUPLICATE_EXAM',
  'AMBIGUOUS_DATE',
  'AMBIGUOUS_CODE',
  'VERSION_CONFLICT',
  'RENDER_FAILED',
  'FILE_TOO_LARGE',
  'EMPTY_PLAN',
  'RATE_LIMITED',
  'LOCK_BUSY',
  'SESSION_EXPIRED',
  'INTERNAL_ERROR',
] as const;

export type McpErrorCode = (typeof MCP_ERROR_CODES)[number];

const DEFAULT_RETRYABLE = new Set<McpErrorCode>(['RATE_LIMITED', 'LOCK_BUSY', 'INTERNAL_ERROR']);

export interface McpErrorPayload {
  code: McpErrorCode;
  message: string;
  details?: Record<string, unknown>;
  retryable: boolean;
}

export interface ItemResult {
  index: number;
  input?: string;
  status: 'applied' | 'skipped' | 'rejected';
  reason?: string;
  handle?: string;
}

export class McpToolError extends Error {
  readonly retryable: boolean;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    readonly code: McpErrorCode,
    message: string,
    options?: { retryable?: boolean; details?: Record<string, unknown>; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = 'McpToolError';
    this.retryable = options?.retryable ?? DEFAULT_RETRYABLE.has(code);
    this.details = options?.details;
  }

  toPayload(): McpErrorPayload {
    return {
      code: this.code,
      message: this.message,
      ...(this.details ? { details: this.details } : {}),
      retryable: this.retryable,
    };
  }
}

export function okStructured(data?: Record<string, unknown>): Record<string, unknown> {
  return { ok: true, ...(data ?? {}) };
}

/**
 * A finished call's structuredContent. A client that is given a structured
 * part shows its AI that part alone and drops the text blocks beside it
 * (Claude, December 2026): a tool that answers in words then looked empty
 * (`{"ok":true}`). So the words the AI has to read — card refs and warnings
 * included — always travel in it too, whatever the tool itself put there.
 * Every tool goes through here; none builds its own answer.
 */
export function answerStructured(text: string, data?: Record<string, unknown>): Record<string, unknown> {
  return { ...okStructured(data), text };
}

export function errorStructured(error: McpToolError): Record<string, unknown> {
  return { ok: false, error: error.toPayload() };
}

/** Maps any thrown error to a client-safe McpToolError without leaking internals. */
export function normalizeToolError(error: unknown): McpToolError {
  if (error instanceof McpToolError) return error;
  if (error instanceof ZodError) {
    const first = error.issues[0];
    const path = first?.path?.length ? `${first.path.join('.')}: ` : '';
    return new McpToolError('INVALID_PARAMS', `Geçersiz parametre: ${path}${first?.message ?? error.message}`, {
      retryable: false,
      details: {
        issues: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message, code: issue.code })),
      },
      cause: error,
    });
  }
  if (error instanceof LlmError) {
    const http = error.toHttpError();
    return new McpToolError('INTERNAL_ERROR', http.message, {
      retryable: error.kind === 'unavailable',
      cause: error,
    });
  }
  if (error instanceof ModuleClosedError) {
    return new McpToolError('MODULE_CLOSED', error.message, { retryable: false, details: { module: error.module }, cause: error });
  }
  if (error instanceof HttpError) {
    switch (error.code) {
      case 'bad_request':
        return new McpToolError('INVALID_PARAMS', error.message, { retryable: false, cause: error });
      case 'not_found':
        return new McpToolError('NOT_FOUND', error.message, { retryable: false, cause: error });
      case 'rate_limited':
        return new McpToolError('RATE_LIMITED', error.message, { retryable: true, cause: error });
      case 'unauthorized':
        return new McpToolError('SESSION_EXPIRED', error.message, { retryable: false, cause: error });
      case 'conflict':
        return new McpToolError('INVALID_PARAMS', error.message, { retryable: false, cause: error });
      case 'llm_unavailable':
        return new McpToolError('INTERNAL_ERROR', error.message, { retryable: true, cause: error });
      case 'llm_invalid_output':
        return new McpToolError('INTERNAL_ERROR', error.message, { retryable: false, cause: error });
      default:
        return new McpToolError(
          'INTERNAL_ERROR',
          error.status < 500 ? error.message : 'Bu araç çalışırken bir sorun çıktı. Tekrar dene.',
          { retryable: error.status >= 500, cause: error },
        );
    }
  }
  return new McpToolError('INTERNAL_ERROR', 'Bu araç çalışırken bir sorun çıktı. Tekrar dene.', {
    retryable: true,
    cause: error,
  });
}

const ITEM_STATUS_MARK: Record<ItemResult['status'], string> = {
  applied: '✓',
  skipped: '⊘',
  rejected: '✗',
};

/** Renders per-item results as concise Turkish Markdown lines for the model. */
export function formatItemResults(results: readonly ItemResult[], heading?: string): string {
  if (results.length === 0) return '';
  const lines = results.map((item) => {
    const mark = ITEM_STATUS_MARK[item.status];
    const label = item.input ?? `#${item.index + 1}`;
    const handle = item.handle ? ` → [${item.handle}]` : '';
    const reason = item.reason ? ` — ${item.reason}` : '';
    return `- ${mark} ${label}${handle}${reason}`;
  });
  return heading ? `${heading}\n${lines.join('\n')}` : lines.join('\n');
}
