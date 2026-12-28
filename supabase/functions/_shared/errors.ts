import type { ApiErrorCode, ApiErrorReason } from './contracts/http.contract.ts';
import { type AppModuleId, moduleClosedText } from './domain/modules.ts';

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  llm_invalid_output: 422,
  llm_unavailable: 503,
  rate_limited: 429,
  internal: 500,
};

/** An error whose message is safe to return to the client. */
export class HttpError extends Error {
  readonly status: number;
  readonly reason: ApiErrorReason | undefined;

  constructor(
    readonly code: ApiErrorCode,
    message: string,
    options?: { cause?: unknown; reason?: ApiErrorReason },
  ) {
    super(message, options);
    this.name = 'HttpError';
    this.reason = options?.reason;
    this.status = STATUS_BY_CODE[code];
  }
}

/** Something was asked of a part the student turned off; the message is for them, and says where it opens. */
export class ModuleClosedError extends HttpError {
  constructor(readonly module: AppModuleId) {
    super('conflict', moduleClosedText(module));
    this.name = 'ModuleClosedError';
  }
}

export type LlmErrorKind = 'unavailable' | 'invalid_output' | 'refused';

export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    /**
     * `hint` is the one part of the failure the student can act on — a missing
     * key, an empty balance. It is written for them, in their language, and is
     * the only internal detail allowed out; `message` stays in the logs.
     */
    options?: { cause?: unknown; hint?: string; affordableTokens?: number; status?: number; missingKey?: boolean },
  ) {
    super(message, options);
    this.name = 'LlmError';
    this.hint = options?.hint;
    this.affordableTokens = options?.affordableTokens;
    this.status = options?.status;
    this.missingKey = options?.missingKey ?? false;
  }

  readonly hint: string | undefined;
  /** The account has no key at all: nothing was asked, so nothing failed. */
  readonly missingKey: boolean;
  /** The provider's HTTP status, when it refused the request outright. */
  readonly status: number | undefined;
  /**
   * On a 402, how many output tokens the balance still covers, when the
   * gateway says so. OpenRouter prices a request at its WORST case — the whole
   * output limit — so a request that would have cost cents is refused outright;
   * asked again with this limit, it goes through.
   */
  readonly affordableTokens: number | undefined;

  toHttpError(): HttpError {
    if (this.kind === 'unavailable') {
      return new HttpError(
        'llm_unavailable',
        this.hint ?? 'Yapay zekâ servisi şu an yanıt vermiyor. Az sonra tekrar dene.',
        { cause: this },
      );
    }
    return new HttpError(
      'llm_invalid_output',
      this.hint ?? 'Yapay zekâ yanıtı beklenen biçimde gelmedi. Tekrar dene.',
      { cause: this, reason: this.missingKey ? 'missing_key' : undefined },
    );
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
