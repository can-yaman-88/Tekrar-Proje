import { APP_VERSION, isDevBuild, PLATFORM } from '../../config/app';
import { toAppError } from '../../lib/errors';
import { isRecordOfNumbers, localStore } from '../../lib/storage';
import { supabase, type Json } from '../supabase';

/** Where in the app an error surfaced. */
export type ErrorSource = 'query' | 'mutation' | 'render' | 'global';

export interface ErrorContext {
  source: ErrorSource;
  /** The query or mutation key, the route, or the handler — whatever narrows it down. */
  where?: string;
}

/** At most this many reports leave one page load, whatever happens. */
const MAX_PER_PAGE = 20;
/** The same error again within this window is the same error. */
export const DEDUPE_MS = 10 * 60 * 1000;
/**
 * When each error was last sent. Kept in localStorage rather than memory, so
 * a page that fails, reloads and fails again — or the same failure in three
 * open tabs — still reaches the server once per window.
 */
const SENT_KEY = 'tekrar.telemetry.sent';

let sentThisPage = 0;

interface Report {
  kind: string;
  message: string;
  detail: Record<string, unknown>;
}

function describe(error: unknown, context: ErrorContext): Report | null {
  const appError = toAppError(error);
  // Only what the student cannot fix: no connection, a wrong form, an expired
  // session are expected, and the app already says so.
  if (appError.kind !== 'server' && appError.kind !== 'unknown') return null;
  // An Edge Function's error envelope carries its request id: the function
  // filed that one itself, with the server-side cause the app never sees.
  if (appError.requestId !== undefined) return null;
  const original = error instanceof Error ? error : null;
  const cause = (appError.cause ?? {}) as { operation?: unknown; code?: unknown };
  return {
    kind: appError.kind,
    message: (original?.message ?? appError.message).slice(0, 500),
    detail: {
      source: context.source,
      where: context.where ?? null,
      name: original?.name ?? null,
      operation: typeof cause.operation === 'string' ? cause.operation : null,
      code: typeof cause.code === 'string' ? cause.code : null,
      stack: original?.stack?.split('\n').slice(0, 12).join('\n') ?? null,
      // The path only: a query string can carry a token from an auth link.
      route: typeof window === 'undefined' ? null : window.location.pathname,
      browser: typeof navigator === 'undefined' ? null : navigator.userAgent.slice(0, 160),
    },
  };
}

const fingerprintOf = (report: Report, context: ErrorContext): string =>
  `${report.kind}|${context.where ?? ''}|${report.message.slice(0, 120)}`;

/** Claims the fingerprint for this window; false when it was sent too recently. */
function claim(fingerprint: string, now: number): boolean {
  const log = localStore.get<Record<string, number>>(SENT_KEY, {}, isRecordOfNumbers);
  const last = log[fingerprint];
  if (last !== undefined && now - last < DEDUPE_MS) return false;
  // Old entries are dropped as new ones come in; the log never grows past a window's worth.
  const fresh: Record<string, number> = { [fingerprint]: now };
  for (const [key, at] of Object.entries(log)) if (now - at < DEDUPE_MS) fresh[key] = at;
  localStore.set(SENT_KEY, fresh);
  return true;
}

/** Resolves true once the server has it. */
async function send(report: Report): Promise<boolean> {
  // Reports belong to an account; signed out there is no one to file them under.
  const { data } = await supabase.auth.getSession();
  if (!data.session) return false;
  const { error } = await supabase.rpc('report_app_error', {
    p_kind: report.kind,
    p_message: report.message,
    p_detail: report.detail as Json,
    p_app_version: APP_VERSION,
    p_platform: PLATFORM,
  });
  return error === null;
}

/**
 * Files an unexpected error with the server, so a failure one student hits is
 * seen without waiting for them to describe it. Best effort and quiet: it
 * never throws, never repeats itself within ten minutes, and stays out of
 * development builds.
 */
export function reportError(error: unknown, context: ErrorContext): void {
  try {
    const report = describe(error, context);
    if (report === null) return;
    if (isDevBuild()) {
      console.warn(`[report] ${context.source}${context.where ? ` ${context.where}` : ''}: ${report.message}`);
      return;
    }
    if (sentThisPage >= MAX_PER_PAGE) return;
    if (!claim(fingerprintOf(report, context), Date.now())) return;
    sentThisPage++;
    void send(report).catch(() => undefined);
  } catch {
    // Reporting must never be the second error.
  }
}
