export type AppErrorKind =
  | 'network'
  | 'unauthorized'
  | 'not_found'
  | 'conflict'
  | 'validation'
  | 'rate_limited'
  | 'server'
  | 'unknown';

/** missing_key: a feature that needs the AI, on an account without a key. */
export type AppErrorReason = 'missing_key';

const RETRYABLE: ReadonlySet<AppErrorKind> = new Set(['network', 'rate_limited', 'server']);

/** The single error type that crosses from the data layer into hooks and UI. */
export class AppError extends Error {
  readonly requestId: string | undefined;
  readonly reason: AppErrorReason | undefined;

  constructor(
    readonly kind: AppErrorKind,
    message: string,
    options?: { cause?: unknown; requestId?: string; reason?: AppErrorReason },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.requestId = options?.requestId;
    this.reason = options?.reason;
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

// Chrome says "Failed to fetch", Firefox "NetworkError when attempting to fetch", Safari "Load failed".
const NETWORK_MESSAGE = /network request failed|failed to fetch|fetch failed|networkerror|load failed|timeout|aborted/i;

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Error && NETWORK_MESSAGE.test(error.message)) {
    return new AppError('network', 'Bağlantı yok gibi görünüyor.', { cause: error });
  }
  return new AppError('unknown', 'Bir şeyler ters gitti.', { cause: error });
}
