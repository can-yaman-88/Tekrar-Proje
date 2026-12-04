// Short handles in place of ids, kept for the whole conversation.
//
// The check-in mints its handles per report (daily-checkin/aliases.ts): a
// report is read once. A conversation is read again and again — the answer
// from yesterday says "T12", and today's question says "onu cumaya al". So a
// thread keeps every handle it has minted (assistant_threads.aliases): a row
// keeps its handle for as long as the thread lives, and a new row gets the
// next free number of its kind.
//
// The model only ever sees handles. Its answer is translated back here; a
// handle it invents — or one of the wrong kind in a field — is not found, and
// whatever would have used it is dropped by the code that checks every id.
import {
  type AssistantHandlePrefix,
  AssistantHandleSchema,
  type ThreadAliases,
} from '../_shared/contracts/assistant.contract.ts';

/** Fields that carry one id or a list of ids, whatever object they sit in. */
const ID_KEY = /Id$/;
const ID_LIST_KEY = /Ids$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** assistant_threads.aliases holds at most 256 KB; past this the new handles live for this answer only. */
const MAX_STORED_BYTES = 240_000;

const prefixOf = (handle: string): AssistantHandlePrefix => handle[0] as AssistantHandlePrefix;

export class ThreadHandles {
  private readonly idByHandle = new Map<string, string>();
  private readonly handleByKey = new Map<string, string>();
  private readonly highest = new Map<AssistantHandlePrefix, number>();
  private minted = 0;

  /** The thread's stored handles; entries that no longer read as handle → id are left behind. */
  static from(stored: unknown): ThreadHandles {
    const handles = new ThreadHandles();
    if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return handles;
    for (const [handle, id] of Object.entries(stored)) {
      if (typeof id !== 'string' || !UUID.test(id) || !AssistantHandleSchema.safeParse(handle).success) continue;
      handles.remember(handle, id.toLowerCase());
    }
    return handles;
  }

  private remember(handle: string, id: string): void {
    const prefix = prefixOf(handle);
    this.idByHandle.set(handle, id);
    this.handleByKey.set(`${prefix}:${id}`, handle);
    const number = Number(handle.slice(1));
    if (number > (this.highest.get(prefix) ?? 0)) this.highest.set(prefix, number);
  }

  /** The handle for a row: the one it already has in this thread, or the next free one of its kind. */
  of(prefix: AssistantHandlePrefix, id: string): string {
    const key = `${prefix}:${id.toLowerCase()}`;
    const known = this.handleByKey.get(key);
    if (known) return known;
    const handle = `${prefix}${(this.highest.get(prefix) ?? 0) + 1}`;
    this.remember(handle, id.toLowerCase());
    this.minted++;
    return handle;
  }

  /** The handle a row already has, without minting one. */
  peek(prefix: AssistantHandlePrefix, id: string): string | null {
    return this.handleByKey.get(`${prefix}:${id.toLowerCase()}`) ?? null;
  }

  /**
   * The id behind a handle of one of the given kinds; null for anything else —
   * an invented handle, a handle of another kind, a bare uuid the model copied
   * from somewhere it should not have.
   */
  idOf(value: string | null | undefined, ...kinds: AssistantHandlePrefix[]): string | null {
    if (typeof value !== 'string') return null;
    const handle = value.trim().replace(/^\[|\]$/g, '').toUpperCase();
    const id = this.idByHandle.get(handle);
    if (!id) return null;
    return kinds.length === 0 || kinds.includes(prefixOf(handle)) ? id : null;
  }

  /** Every id behind a list of handles of one kind, each once, in order; the unknown ones counted. */
  idsOf(values: readonly string[], ...kinds: AssistantHandlePrefix[]): { ids: string[]; unknown: number } {
    const ids: string[] = [];
    let unknown = 0;
    for (const value of values) {
      const id = this.idOf(value, ...kinds);
      if (id === null) unknown++;
      else if (!ids.includes(id)) ids.push(id);
    }
    return { ids, unknown };
  }

  /** What kind of row a handle names, when it names one. */
  kindOf(value: string): { prefix: AssistantHandlePrefix; id: string } | null {
    const handle = value.trim().replace(/^\[|\]$/g, '').toUpperCase();
    const id = this.idByHandle.get(handle);
    return id ? { prefix: prefixOf(handle), id } : null;
  }

  /**
   * Translates every id field of an answer back to real ids, for the
   * check-in engine. Walks the structure rather than naming fields — the
   * same rule as the check-in's own aliases: `taskId`, `courseIds`… alike.
   * Anything unknown stays as it was, for the engine to reject.
   */
  resolve<T>(value: T): T {
    return this.walk(value) as T;
  }

  private walk(node: unknown, key = ''): unknown {
    if (Array.isArray(node)) {
      return node.map((item) =>
        typeof item === 'string' && ID_LIST_KEY.test(key) ? (this.idOf(item) ?? item) : this.walk(item),
      );
    }
    if (node !== null && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [field, value] of Object.entries(node)) {
        out[field] =
          typeof value === 'string' && ID_KEY.test(field) ? (this.idOf(value) ?? value) : this.walk(value, field);
      }
      return out;
    }
    return node;
  }

  /** Whether this answer minted anything the thread has to keep. */
  get changed(): boolean {
    return this.minted > 0;
  }

  /** A copy that mints preview handles without changing this instance (dry_run / propose). */
  clone(): ThreadHandles {
    return ThreadHandles.from(this.toStored());
  }

  /** What assistant_threads.aliases stores; null when it would not fit. */
  toStored(): ThreadAliases | null {
    const stored: ThreadAliases = Object.fromEntries(this.idByHandle);
    return new TextEncoder().encode(JSON.stringify(stored)).byteLength <= MAX_STORED_BYTES ? stored : null;
  }
}
