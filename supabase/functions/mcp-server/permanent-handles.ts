// Permanent row handles for MCP sessions (SARTNAME 1.5, TASARIM B.6, KARARLAR #10).
//
// Every study row's MCP handle is `<LETTER><first 8 lowercase hex digits of UUID>`
// (e.g. `Tb3f91a2c`), identical across conversations and sessions. Tool arguments
// are scanned before the tool runs, bulk-resolved from Postgres using primary-key
// UUID range scans (`idRange`), and loaded into a `PermanentHandles` subclass of
// `ThreadHandles` so `assistant-chat/tools/*` keeps working unchanged.
//
// The in-app web assistant stays on sequential `ThreadHandles` (`T12`).
// MAS two-letter codes (`MP…`, `MG…`, 10 chars) and Okul radarı codes (`U…`) are
// untouched and never collide with single-letter study handles.
import type { AssistantHandlePrefix, ThreadAliases } from '../_shared/contracts/assistant.contract.ts';
import { resolveMasTaskCodes } from '../_shared/mas-load.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { ThreadHandles } from '../assistant-chat/handles.ts';
import type { StudentSnapshot } from '../assistant-chat/snapshot.ts';
import { McpToolError } from './errors.ts';

/**
 * All permanent single-letter handle prefixes:
 *   Existing: D course · K topic · T task · S exam · H mistake · P directive ·
 *             M memory · F chat file · E attachment · Q past exam question ·
 *             C card · N note · Z assistant message (canvas quiz/doc) · G MAS task (read-only)
 *   Planned / extended: A study attempt · O topic pattern · B class session · Y student question
 */
export const PERMANENT_CODE_PREFIXES = [
  'D',
  'K',
  'T',
  'S',
  'H',
  'P',
  'M',
  'F',
  'E',
  'Q',
  'C',
  'N',
  'Z',
  'G',
  'A',
  'O',
  'B',
  'Y',
] as const;

export type PermanentCodePrefix = (typeof PERMANENT_CODE_PREFIXES)[number];

const ASSISTANT_PREFIX_SET = new Set<string>([
  'T',
  'K',
  'D',
  'S',
  'H',
  'F',
  'E',
  'P',
  'M',
  'Q',
  'C',
  'N',
  'Z',
  'G',
]);

export interface PermanentCodeSpec {
  prefix: PermanentCodePrefix;
  /** Database table backing this prefix (omitted when delegated or pending a later phase). */
  table?: string;
  /** Column used to display candidate names on AMBIGUOUS_CODE collisions. */
  labelColumn: string;
  /** Exclude project-scoped rows when querying shared study tables (notes/attachments). */
  excludeProjectRows?: boolean;
  /** Delegated to `_shared/mas-load.ts` (preserves the study/MAS glass wall). */
  viaMasLoad?: boolean;
  /** Table arrives in a later phase (3a/3b); resolver skips table scan and checks tombstones only. */
  pendingTable?: boolean;
}

/** Extensible registry mapping each permanent handle letter to its backing table. */
export const PERMANENT_CODE_SPECS: Readonly<Record<PermanentCodePrefix, PermanentCodeSpec>> = {
  D: { prefix: 'D', table: 'courses', labelColumn: 'name' },
  K: { prefix: 'K', table: 'topics', labelColumn: 'title' },
  T: { prefix: 'T', table: 'tasks', labelColumn: 'title' },
  S: { prefix: 'S', table: 'exams', labelColumn: 'title' },
  H: { prefix: 'H', table: 'topic_mistakes', labelColumn: 'body' },
  P: { prefix: 'P', table: 'plan_standing_directives', labelColumn: 'label' },
  M: { prefix: 'M', table: 'assistant_memories', labelColumn: 'body' },
  F: { prefix: 'F', table: 'assistant_files', labelColumn: 'original_filename' },
  E: { prefix: 'E', table: 'attachments', labelColumn: 'title', excludeProjectRows: true },
  Q: { prefix: 'Q', table: 'past_exam_questions', labelColumn: 'body' },
  C: { prefix: 'C', table: 'cards', labelColumn: 'front' },
  N: { prefix: 'N', table: 'notes', labelColumn: 'title', excludeProjectRows: true },
  Z: { prefix: 'Z', table: 'assistant_messages', labelColumn: 'content' },
  G: { prefix: 'G', labelColumn: 'title', viaMasLoad: true },
  B: { prefix: 'B', table: 'class_sessions', labelColumn: 'start_time' },
  A: { prefix: 'A', table: 'study_attempts', labelColumn: 'title' },
  O: { prefix: 'O', table: 'topic_patterns', labelColumn: 'title' },
  Y: { prefix: 'Y', table: 'student_questions', labelColumn: 'text' },
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERMANENT_CODE_RE = /^([DKTSHPMEFQCNZGAOBY])([0-9a-f]{8})$/i;
const LEGACY_SEQUENTIAL_RE = /^[DKTSHPMEFQCNZGAOBY][1-9][0-9]{0,4}$/;
const MAS_CODE_RE = /^M[PGSLHRAENF][0-9a-f]{8}$/i;
const SCHOOL_CODE_RE = /^U[0-9a-f]{8}$/i;

const stripBrackets = (raw: string): string => raw.trim().replace(/^\[|\]$/g, '');

/** Deterministic 8-hex fallback for synthetic non-UUID ids (e.g. unwritten routine occurrences). */
function fnv1aHex8(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Permanent handle for a row UUID: `<LETTER><first 8 lowercase hex chars>`. */
export function codeOf(prefix: PermanentCodePrefix, id: string): string {
  const clean = id.trim().toLowerCase();
  if (UUID_RE.test(clean)) return `${prefix}${clean.slice(0, 8)}`;
  return `${prefix}${fnv1aHex8(clean)}`;
}

/** Inclusive UUID range matching every UUID starting with `hex8`, using the PK B-tree index. */
export function idRange(hex8: string): { from: string; to: string } {
  const h = hex8.toLowerCase();
  return {
    from: `${h}-0000-0000-0000-000000000000`,
    to: `${h}-ffff-ffff-ffff-ffffffffffff`,
  };
}

export interface ParsedPermanentCode {
  prefix: PermanentCodePrefix;
  hex8: string;
  normalized: string;
}

/** True for MAS 2-letter codes (`MPb3f91a2c`, `MG…`, 10 chars). */
export const isMasCode = (raw: string): boolean => MAS_CODE_RE.test(stripBrackets(raw));

/** True for Okul radarı codes (`U1a2b3c4d`, 9 chars). */
export const isSchoolCode = (raw: string): boolean => SCHOOL_CODE_RE.test(stripBrackets(raw));

/** Parses a single-letter permanent handle (`Tb3f91a2c`, `[Tb3f91a2c]`); null for MAS/U/legacy/other strings. */
export function parsePermanentCode(raw: string): ParsedPermanentCode | null {
  const clean = stripBrackets(raw);
  if (clean.length !== 9) return null;
  if (MAS_CODE_RE.test(clean) || SCHOOL_CODE_RE.test(clean)) return null;
  const match = PERMANENT_CODE_RE.exec(clean);
  if (!match) return null;
  const prefix = match[1]!.toUpperCase() as PermanentCodePrefix;
  const hex8 = match[2]!.toLowerCase();
  return { prefix, hex8, normalized: `${prefix}${hex8}` };
}

/** True for legacy sequential thread handles like `T12`, `K4`, `D1` (rejected with a clear upgrade message in MCP). */
export function isLegacySequentialHandle(raw: string): boolean {
  const clean = stripBrackets(raw);
  if (MAS_CODE_RE.test(clean) || SCHOOL_CODE_RE.test(clean)) return false;
  return LEGACY_SEQUENTIAL_RE.test(clean);
}

/** Argument keys known to hold a single row handle. */
const SINGLE_HANDLE_KEYS = new Set([
  'task',
  'taskId',
  'topic',
  'topicId',
  'course',
  'courseId',
  'exam',
  'examId',
  'mistake',
  'mistakeId',
  'directive',
  'directiveId',
  'memory',
  'memoryId',
  'file',
  'fileId',
  'attachment',
  'attachmentId',
  'card',
  'cardId',
  'note',
  'noteId',
  'attempt',
  'attemptId',
  'pattern',
  'patternId',
  'quiz',
  'document',
  'into',
  'block',
  'blockId',
]);

/** Argument keys known to hold an array of row handles. */
const LIST_HANDLE_KEYS = new Set([
  'tasks',
  'taskIds',
  'topics',
  'topicIds',
  'courses',
  'courseIds',
  'exams',
  'examIds',
  'files',
  'fileIds',
  'cards',
  'cardIds',
  'patterns',
  'patternIds',
  'notes',
  'noteIds',
  'blocks',
  'rewriteCards',
  'approve',
  'suspend',
  'activate',
  'archive',
  'unarchive',
  'delete',
  'from',
  'resolve',
  'remove',
  'forget',
  'replacesTaskIds',
  'restore',
  'rows',
]);

export interface CollectedHandleArgs {
  codes: ParsedPermanentCode[];
  legacy: string[];
}

/**
 * Walks tool arguments and collects every permanent code and legacy sequential
 * handle appearing in handle-bearing fields. Free-text fields (titles, markdown,
 * pointTable labels like "Q1", quiz question ids like "q1") are left untouched.
 */
export function collectHandleArgs(args: unknown): CollectedHandleArgs {
  const byCode = new Map<string, ParsedPermanentCode>();
  const legacySet = new Set<string>();

  const inspect = (raw: string, key: string): void => {
    const clean = stripBrackets(raw);
    if (!clean) return;
    // Special sentinel / compatibility values that are not study handles.
    if ((key === 'topic' || key === 'course' || key === 'task') && clean.toLowerCase() === 'none') return;
    if (key === 'document' && UUID_RE.test(clean)) return;
    if (key === 'card' && clean.includes(':')) return;
    if (isMasCode(clean) || isSchoolCode(clean)) return;

    const parsed = parsePermanentCode(clean);
    if (parsed) {
      byCode.set(parsed.normalized, parsed);
      return;
    }
    if (isLegacySequentialHandle(clean)) {
      legacySet.add(clean);
    }
  };

  const walk = (node: unknown, key: string): void => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      if (SINGLE_HANDLE_KEYS.has(key)) inspect(node, key);
      return;
    }
    if (Array.isArray(node)) {
      if (LIST_HANDLE_KEYS.has(key)) {
        for (const item of node) {
          if (typeof item === 'string') inspect(item, key);
          else walk(item, '');
        }
        return;
      }
      for (const item of node) walk(item, '');
      return;
    }
    if (typeof node === 'object') {
      for (const [field, value] of Object.entries(node as Record<string, unknown>)) {
        walk(value, field);
      }
    }
  };

  walk(args, '');
  return { codes: [...byCode.values()], legacy: [...legacySet] };
}

export interface ResolvedRowCandidate {
  id: string;
  label: string;
}

/** Backend interface for resolving permanent codes & tombstones (injectable for unit tests). */
export interface PermanentCodeResolver {
  findRows(prefix: PermanentCodePrefix, hex8List: readonly string[]): Promise<ResolvedRowCandidate[]>;
  findTombstones(prefix: PermanentCodePrefix, hex8List: readonly string[]): Promise<Set<string>>;
}

const shortLabel = (value: unknown, fallback: string): string => {
  if (typeof value !== 'string') return fallback;
  const flat = value.replace(/\s+/g, ' ').trim();
  if (!flat) return fallback;
  return flat.length > 80 ? `${flat.slice(0, 79)}…` : flat;
};

/** Production DB resolver: RLS-scoped user client for study tables, service role for tombstones & G read-only window. */
export function createDbCodeResolver(service: TypedClient, user: TypedClient, userId: string): PermanentCodeResolver {
  return {
    async findRows(prefix, hex8List) {
      const unique = [...new Set(hex8List.map((h) => h.toLowerCase()).filter((h) => /^[0-9a-f]{8}$/.test(h)))];
      if (unique.length === 0) return [];
      const spec = PERMANENT_CODE_SPECS[prefix];
      if (spec.pendingTable) return [];
      if (spec.viaMasLoad) return await resolveMasTaskCodes(service, userId, unique);
      if (!spec.table) return [];

      const out: ResolvedRowCandidate[] = [];
      for (let i = 0; i < unique.length; i += 25) {
        const chunk = unique.slice(i, i + 25);
        // Dynamic table lookup across the study schema; typed generically to keep strict checking clean.
        // deno-lint-ignore no-explicit-any
        let query: any = (user as any)
          .from(spec.table)
          .select(spec.labelColumn === 'id' ? 'id' : `id, ${spec.labelColumn}`)
          .eq('user_id', userId);
        if (spec.excludeProjectRows) {
          query = query.is('mas_project_id', null);
        }
        if (chunk.length === 1) {
          const range = idRange(chunk[0]!);
          query = query.gte('id', range.from).lte('id', range.to);
        } else {
          const orFilter = chunk
            .map((h) => {
              const range = idRange(h);
              return `and(id.gte.${range.from},id.lte.${range.to})`;
            })
            .join(',');
          query = query.or(orFilter);
        }
        const { data, error } = await query;
        if (error) {
          throw new McpToolError('INTERNAL_ERROR', `Kalıcı kodlar çözülürken veritabanı hatası (${prefix}).`, {
            retryable: true,
            cause: error,
          });
        }
        for (const row of (data ?? []) as Record<string, unknown>[]) {
          if (typeof row.id !== 'string') continue;
          out.push({
            id: row.id.toLowerCase(),
            label: shortLabel(row[spec.labelColumn], codeOf(prefix, row.id)),
          });
        }
      }
      return out;
    },

    async findTombstones(prefix, hex8List) {
      const unique = [...new Set(hex8List.map((h) => h.toLowerCase()).filter((h) => /^[0-9a-f]{8}$/.test(h)))];
      if (unique.length === 0) return new Set<string>();
      const { data, error } = await service
        .from('deleted_code_tombstones')
        .select('hex8')
        .eq('user_id', userId)
        .eq('kind', prefix)
        .in('hex8', unique);
      if (error) return new Set<string>();
      return new Set((data ?? []).map((row) => row.hex8.toLowerCase()));
    },
  };
}

/**
 * Drop-in replacement for `ThreadHandles` in MCP sessions.
 * Emits permanent `<LETTER><8hex>` handles, resolves pre-fetched codes without
 * mutating `assistant_threads.aliases`, and supports `.clone()` for dry_run/propose.
 */
export class PermanentHandles extends ThreadHandles {
  private readonly permanentByCode = new Map<string, string>();
  private readonly permanentByKey = new Map<string, string>();

  /** Pre-registers a verified permanent code → UUID mapping. */
  rememberPermanent(prefix: PermanentCodePrefix, id: string): string {
    const lowerId = id.toLowerCase();
    const code = codeOf(prefix, lowerId);
    this.permanentByCode.set(code, lowerId);
    this.permanentByKey.set(`${prefix}:${lowerId}`, code);
    return code;
  }

  override of(prefix: AssistantHandlePrefix, id: string): string {
    return this.rememberPermanent(prefix, id);
  }

  override peek(prefix: AssistantHandlePrefix, id: string): string | null {
    const lowerId = id.toLowerCase();
    const known = this.permanentByKey.get(`${prefix}:${lowerId}`);
    if (known) return known;
    return UUID_RE.test(lowerId) ? codeOf(prefix, lowerId) : null;
  }

  override idOf(value: string | null | undefined, ...kinds: AssistantHandlePrefix[]): string | null {
    if (typeof value !== 'string') return null;
    const parsed = parsePermanentCode(value);
    if (!parsed) return null;
    if (kinds.length > 0 && !kinds.includes(parsed.prefix as AssistantHandlePrefix)) return null;
    return this.permanentByCode.get(parsed.normalized) ?? null;
  }

  /** Resolves any permanent prefix (including MCP-only prefixes like A, B, Y) to its row UUID. */
  permanentIdOf(value: string | null | undefined, ...kinds: PermanentCodePrefix[]): string | null {
    if (typeof value !== 'string') return null;
    const parsed = parsePermanentCode(value);
    if (!parsed) return null;
    if (kinds.length > 0 && !kinds.includes(parsed.prefix)) return null;
    return this.permanentByCode.get(parsed.normalized) ?? null;
  }

  override kindOf(value: string): { prefix: AssistantHandlePrefix; id: string } | null {
    const parsed = parsePermanentCode(value);
    if (!parsed || !ASSISTANT_PREFIX_SET.has(parsed.prefix)) return null;
    const id = this.permanentByCode.get(parsed.normalized);
    return id ? { prefix: parsed.prefix as AssistantHandlePrefix, id } : null;
  }

  /** Permanent codes live in row UUIDs, so `assistant_threads.aliases` needs no write. */
  override get changed(): boolean {
    return false;
  }

  override clone(): PermanentHandles {
    const copy = new PermanentHandles();
    for (const [code, id] of this.permanentByCode) {
      copy.permanentByCode.set(code, id);
      copy.permanentByKey.set(`${code[0]}:${id}`, code);
    }
    return copy;
  }

  override toStored(): ThreadAliases | null {
    const entries: [string, string][] = [];
    for (const [code, id] of this.permanentByCode) {
      if (ASSISTANT_PREFIX_SET.has(code[0]!) && UUID_RE.test(id)) entries.push([code, id]);
    }
    return Object.fromEntries(entries);
  }

  /** Seeds every row already loaded in the study snapshot with zero extra DB calls. */
  seedFromSnapshot(snapshot: StudentSnapshot | undefined): void {
    if (!snapshot) return;
    const { context } = snapshot;
    for (const c of context.courses) this.rememberPermanent('D', c.id);
    for (const t of context.topics) this.rememberPermanent('K', t.id);
    for (const task of context.tasks) this.rememberPermanent('T', task.id);
    for (const exam of context.exams) this.rememberPermanent('S', exam.id);
    for (const m of context.openMistakes) this.rememberPermanent('H', m.id);
    for (const m of snapshot.closedMistakes) this.rememberPermanent('H', m.id);
    for (const d of snapshot.directives) this.rememberPermanent('P', d.id);
    for (const mem of snapshot.memories) this.rememberPermanent('M', mem.id);
    for (const n of snapshot.notes) this.rememberPermanent('N', n.id);
    for (const n of snapshot.noteIndex) this.rememberPermanent('N', n.id);
    for (const q of snapshot.pastQuestions) this.rememberPermanent('Q', q.id);
    for (const c of snapshot.pointedCards) this.rememberPermanent('C', c.id);
    for (const z of snapshot.quizzes) this.rememberPermanent('Z', z.messageId);
    for (const side of context.sideTasks ?? []) this.rememberPermanent('G', side.id);
    for (const att of snapshot.attachments) this.rememberPermanent('E', att.id);
    for (const f of snapshot.files) this.rememberPermanent('F', f.id);
    for (const f of snapshot.earlierFiles) this.rememberPermanent('F', f.id);
    for (const item of snapshot.pointed) {
      const kindMap: Record<string, PermanentCodePrefix | undefined> = {
        course: 'D',
        topic: 'K',
        task: 'T',
        exam: 'S',
        mistake: 'H',
        attachment: 'E',
        note: 'N',
        card: 'C',
        question: 'Q',
        quiz: 'Z',
      };
      const p = kindMap[item.ref.kind];
      if (p) this.rememberPermanent(p, item.ref.id);
    }
  }

  /**
   * Strictly resolves every permanent code present in `args` before tool execution:
   * - Legacy sequential handle (`T12`) → INVALID_PARAMS upgrade hint
   * - Multiple live rows matching the same 8-hex prefix → AMBIGUOUS_CODE with candidate names
   * - Zero live rows + tombstone present → NOT_FOUND `"<code > silinmiş."`
   * - Zero live rows + no tombstone → NOT_FOUND `"<code> bulunamadı."`
   */
  async resolveArguments(args: unknown, resolver: PermanentCodeResolver): Promise<void> {
    const { codes, legacy } = collectHandleArgs(args);
    if (legacy.length > 0) {
      throw new McpToolError(
        'INVALID_PARAMS',
        `${legacy[0]} eski biçimli bir tutamaç: kodlar artık kalıcı; get_state ile güncel kodu al.`,
        { details: { legacyHandles: legacy } },
      );
    }
    if (codes.length === 0) return;

    const byPrefix = new Map<PermanentCodePrefix, ParsedPermanentCode[]>();
    for (const item of codes) {
      if (this.permanentByCode.has(item.normalized)) continue;
      const list = byPrefix.get(item.prefix) ?? [];
      list.push(item);
      byPrefix.set(item.prefix, list);
    }
    if (byPrefix.size === 0) return;

    const missingByPrefix = new Map<PermanentCodePrefix, ParsedPermanentCode[]>();

    await Promise.all(
      [...byPrefix.entries()].map(async ([prefix, items]) => {
        const rows = await resolver.findRows(prefix, items.map((item) => item.hex8));
        for (const item of items) {
          const matches = rows.filter((row) => row.id.replace(/-/g, '').toLowerCase().startsWith(item.hex8));
          if (matches.length === 1) {
            this.rememberPermanent(prefix, matches[0]!.id);
          } else if (matches.length > 1) {
            const candidates = matches.map((row) => row.label);
            throw new McpToolError(
              'AMBIGUOUS_CODE',
              `${item.normalized} birden fazla satırla eşleşiyor: ${candidates.map((c) => `"${c}"`).join(', ')}.`,
              { details: { code: item.normalized, candidates } },
            );
          } else {
            const miss = missingByPrefix.get(prefix) ?? [];
            miss.push(item);
            missingByPrefix.set(prefix, miss);
          }
        }
      }),
    );

    if (missingByPrefix.size === 0) return;

    // Check tombstones to distinguish deleted codes from unknown codes.
    const tombstoneSets = new Map<PermanentCodePrefix, Set<string>>();
    await Promise.all(
      [...missingByPrefix.entries()].map(async ([prefix, items]) => {
        tombstoneSets.set(prefix, await resolver.findTombstones(prefix, items.map((item) => item.hex8)));
      }),
    );

    for (const [prefix, items] of missingByPrefix) {
      const tombstones = tombstoneSets.get(prefix) ?? new Set<string>();
      const first = items[0]!;
      if (tombstones.has(first.hex8)) {
        throw new McpToolError('NOT_FOUND', `${first.normalized} silinmiş.`, {
          details: { code: first.normalized, deleted: true },
        });
      }
      throw new McpToolError('NOT_FOUND', `${first.normalized} bulunamadı.`, {
        details: { code: first.normalized, deleted: false },
      });
    }
  }

  /**
   * Non-throwing bulk lookup for codes extracted from free-text Markdown
   * (e.g. `daily_note` planCheck or `post_message` citations). Unknown or deleted
   * codes are silently skipped so callers can report them in their own format.
   */
  async resolveBestEffort(rawCodes: readonly string[], resolver: PermanentCodeResolver): Promise<void> {
    const byPrefix = new Map<PermanentCodePrefix, ParsedPermanentCode[]>();
    for (const raw of rawCodes) {
      const parsed = parsePermanentCode(raw);
      if (!parsed || this.permanentByCode.has(parsed.normalized)) continue;
      const list = byPrefix.get(parsed.prefix) ?? [];
      if (!list.some((item) => item.hex8 === parsed.hex8)) list.push(parsed);
      byPrefix.set(parsed.prefix, list);
    }
    if (byPrefix.size === 0) return;

    await Promise.all(
      [...byPrefix.entries()].map(async ([prefix, items]) => {
        const rows = await resolver.findRows(prefix, items.map((item) => item.hex8)).catch(() => []);
        for (const item of items) {
          const matches = rows.filter((row) => row.id.replace(/-/g, '').toLowerCase().startsWith(item.hex8));
          if (matches.length === 1) this.rememberPermanent(prefix, matches[0]!.id);
        }
      }),
    );
  }
}

/** Resolves a permanent handle from either PermanentHandles or ThreadHandles (for A/B/Y + study prefixes). */
export function resolvePermanentId(
  handles: ThreadHandles,
  value: string | null | undefined,
  ...kinds: PermanentCodePrefix[]
): string | null {
  if (handles instanceof PermanentHandles) {
    return handles.permanentIdOf(value, ...kinds);
  }
  const assistantKinds = kinds.filter((k): k is AssistantHandlePrefix => ASSISTANT_PREFIX_SET.has(k));
  if (kinds.length > 0 && assistantKinds.length === 0) return null;
  return handles.idOf(value, ...assistantKinds);
}
