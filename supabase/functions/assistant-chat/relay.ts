// An answer handed from one worker to the next.
//
// A worker of this function lives EDGE_WALL_CLOCK_MS — 150 s on Supabase's
// Free plan, 400 s on a paid one — and stops taking new requests halfway
// through that life: edge-runtime's per_worker supervisor retires it then
// and shuts it down at the end. Deep research followed by a written document
// takes longer than one life, and a slower, better model takes longer still.
// So an answer does not have to fit into one worker: before a step it has no
// time left for, it hands on.
//
//   checkpoint  what the answer has so far — tool results, web sources, where
//               it is in its steps — goes into assistant_turn_relays, with a
//               fresh token;
//   hand on     the function calls itself, { action: 'continue', answerId,
//               token }, with the student's own JWT. The new invocation says
//               "accepted" at once and goes on in the background, from where
//               the last one stopped, on its own clock;
//   claim       a token is good once: a "continue" sent twice runs once.
//
// A retired worker cannot get the request back, so what it hands on lands on
// a fresh worker with a whole wall clock. A younger worker may receive its own
// request; it then waits until it is retired and hands on again, so the step
// still starts with a whole clock. An answer that cannot hand on — no relay
// table yet, a JWT about to expire, too many hops — goes on where it is, with
// the time it has, as it always did.
import type { Env } from '../_shared/env.ts';
import type { Json } from '../_shared/database.types.ts';
import type { TypedClient } from '../_shared/supabase.ts';

/** This worker: its requests share the module, so they share these. */
export const WORKER_ID = crypto.randomUUID();
export const WORKER_STARTED_AT = Date.now();

/** Kept back from a worker's wall clock: its boot, the last writes, the hand-off itself. */
export const WALL_CLOCK_MARGIN_MS = 12_000;
/** Workers one answer may run on. */
export const MAX_HOPS = 12;
/** However many workers it uses, an answer ends within this. */
export const MAX_TURN_MS = 15 * 60_000;
/** The student's JWT has to outlive the next step by this much, or the step stays here. */
const JWT_SPARE_MS = 30_000;
/** How long the next invocation has to say "accepted". */
const HAND_ON_TIMEOUT_MS = 20_000;

/** The header a hand-off carries: which worker sent it. */
export const RELAY_FROM_HEADER = 'x-assistant-relay-from';

export type EdgePolicy = Env['EDGE_RUNTIME_POLICY'];
type ClockEnv = Pick<Env, 'EDGE_WALL_CLOCK_MS' | 'EDGE_RUNTIME_POLICY'>;

/** The longest wall clock Supabase gives a worker (paid plans). */
const PLATFORM_MAX_WALL_CLOCK_MS = 400_000;
/** Set once this worker has shown it lives longer than EDGE_WALL_CLOCK_MS says. */
let provenWallClockMs = 0;

/**
 * The wall clock this worker lives by: EDGE_WALL_CLOCK_MS — or the platform's
 * longest, once a request has reached this worker past half the configured
 * life. A retired worker takes none, so that request proves the deployment is
 * on a plan with a longer clock than it was told (a paid project without the
 * 400000 setting). Without this, a hand-off would keep coming back to a worker
 * it believes is too old to take it.
 */
export function wallClockMs(env: ClockEnv): number {
  return Math.max(env.EDGE_WALL_CLOCK_MS, provenWallClockMs);
}

/**
 * Every request, as it arrives: what its arrival says about this worker's
 * clock (wallClockMs). `ownHandOff`: this worker sent it — after it believed
 * itself retired, so its coming back is proof without any slack.
 */
export function noteRequestArrival(env: ClockEnv, ownHandOff = false, now = Date.now(), workerStartedAt = WORKER_STARTED_AT): void {
  if (env.EDGE_RUNTIME_POLICY === 'oneshot' || provenWallClockMs >= PLATFORM_MAX_WALL_CLOCK_MS) return;
  const age = now - workerStartedAt;
  // A few seconds of slack: a request accepted just before retirement may start a little later.
  if (age > env.EDGE_WALL_CLOCK_MS / 2 + (ownHandOff ? 1_000 : 5_000)) {
    provenWallClockMs = PLATFORM_MAX_WALL_CLOCK_MS;
    console.warn(JSON.stringify({ event: 'wall_clock_longer_than_configured', ageMs: age, configured: env.EDGE_WALL_CLOCK_MS }));
  }
}

/** For tests: forget what earlier requests proved. */
export function resetProvenWallClock(): void {
  provenWallClockMs = 0;
}

/**
 * When this invocation has to be done by. Under per_worker, requests share a
 * worker and its clock started when the worker did; under oneshot every
 * request has a worker of its own.
 */
export function invocationDeadline(env: ClockEnv, requestStartedAt: number, workerStartedAt = WORKER_STARTED_AT): number {
  const start = env.EDGE_RUNTIME_POLICY === 'oneshot' ? requestStartedAt : Math.min(requestStartedAt, workerStartedAt);
  return start + wallClockMs(env) - WALL_CLOCK_MARGIN_MS;
}

/** Whether new requests no longer reach this worker: past half its life (or one worker per request). */
export function workerRetired(env: ClockEnv, now: number, workerStartedAt = WORKER_STARTED_AT): boolean {
  return env.EDGE_RUNTIME_POLICY === 'oneshot' || now - workerStartedAt >= wallClockMs(env) / 2 + 1_000;
}

/** When the worker stops taking requests: a hand-off sent after it reaches a fresh one. */
export function retiresAt(env: ClockEnv, workerStartedAt = WORKER_STARTED_AT): number {
  return workerStartedAt + wallClockMs(env) / 2 + 1_500;
}

/** When the bearer JWT expires, in epoch ms; null when it cannot be read. Already verified by the gateway. */
export function jwtExpiresAt(authorization: string | null): number | null {
  const token = authorization?.replace(/^Bearer\s+/i, '') ?? '';
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '=')));
    return typeof json.exp === 'number' ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** What a hand-off needs from the request that started the answer. */
export interface RelayLink {
  /** The student's own "Bearer …": the next invocation reads and writes as them. */
  authorization: string;
  apikey: string;
  /** This function's own address. */
  url: string;
  /** The worker that sent the request this invocation is running, when it was a hand-off. */
  from: string | null;
}

export function relayLinkOf(req: Request, env: Pick<Env, 'SUPABASE_URL' | 'SUPABASE_ANON_KEY' | 'ASSISTANT_RELAY_URL'>): RelayLink | null {
  const authorization = req.headers.get('Authorization');
  if (!authorization) return null;
  return {
    authorization,
    apikey: req.headers.get('apikey') ?? env.SUPABASE_ANON_KEY,
    url: env.ASSISTANT_RELAY_URL ?? `${env.SUPABASE_URL.replace(/\/$/, '')}/functions/v1/assistant-chat`,
    from: req.headers.get(RELAY_FROM_HEADER),
  };
}

/** Whether the JWT lives long enough for a step of `needMs` on the next worker. */
export function jwtCovers(link: RelayLink, needMs: number, now = Date.now()): boolean {
  const expiresAt = jwtExpiresAt(link.authorization);
  return expiresAt === null || expiresAt - now > needMs + JWT_SPARE_MS;
}

/** A database from before the relays (20261016000000): Postgres' "undefined table", or PostgREST's own. */
const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

/** The relay rows, by the service role: the app never reads them. */
export class RelayStore {
  /** False once the database said it has no relay table: the answer stays on its worker. */
  available = true;

  constructor(
    private readonly service: TypedClient,
    private readonly userId: string,
  ) {}

  /** The answer's state so far, with a new token for the next invocation; null when it could not be kept. */
  async save(answerId: string, state: unknown, hops: number): Promise<string | null> {
    if (!this.available) return null;
    const token = crypto.randomUUID();
    const { error } = await this.service
      .from('assistant_turn_relays')
      .upsert({ answer_id: answerId, user_id: this.userId, token, hops, state: state as Json }, { onConflict: 'answer_id' });
    if (error) {
      if (MISSING_TABLE.has(error.code) || /assistant_turn_relays/.test(error.message)) this.available = false;
      console.warn(JSON.stringify({ event: 'relay_save_failed', answerId, code: error.code, message: error.message }));
      return null;
    }
    return token;
  }

  /**
   * The state handed on, for the invocation holding the token. The token is
   * spent at once, so a request sent twice continues the answer once.
   */
  async claim(answerId: string, token: string): Promise<{ state: unknown; hops: number } | null> {
    const { data, error } = await this.service
      .from('assistant_turn_relays')
      .update({ token: crypto.randomUUID() })
      .eq('answer_id', answerId)
      .eq('user_id', this.userId)
      .eq('token', token)
      .select('state, hops');
    if (error) {
      console.warn(JSON.stringify({ event: 'relay_claim_failed', answerId, message: error.message }));
      return null;
    }
    const row = data[0];
    return row ? { state: row.state, hops: row.hops } : null;
  }

  /** The answer ended: nothing left to hand on. Older rows of this student that never finished go too. */
  async drop(answerId: string): Promise<void> {
    if (!this.available) return;
    const dayAgo = new Date(Date.now() - 24 * 3_600_000).toISOString();
    const [mine, old] = await Promise.all([
      this.service.from('assistant_turn_relays').delete().eq('answer_id', answerId).eq('user_id', this.userId),
      this.service.from('assistant_turn_relays').delete().eq('user_id', this.userId).lt('updated_at', dayAgo),
    ]);
    const error = mine.error ?? old.error;
    if (error && !MISSING_TABLE.has(error.code)) console.warn(JSON.stringify({ event: 'relay_drop_failed', answerId, message: error.message }));
  }
}

/** Sends the answer on to the next invocation; true once it said it took it. */
export async function handOn(link: RelayLink, answerId: string, token: string): Promise<boolean> {
  try {
    const response = await fetch(link.url, {
      method: 'POST',
      headers: {
        Authorization: link.authorization,
        apikey: link.apikey,
        'Content-Type': 'application/json',
        [RELAY_FROM_HEADER]: WORKER_ID,
      },
      body: JSON.stringify({ action: 'continue', answerId, token }),
      signal: AbortSignal.timeout(HAND_ON_TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => null);
    const accepted = response.ok && typeof body === 'object' && body !== null && (body as { accepted?: unknown }).accepted === true;
    if (!accepted) console.warn(JSON.stringify({ event: 'relay_refused', answerId, status: response.status }));
    return accepted;
  } catch (error) {
    console.warn(JSON.stringify({ event: 'relay_unreachable', answerId, message: error instanceof Error ? error.message : String(error) }));
    return false;
  }
}
