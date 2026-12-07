// Unit tests for Faz 2b (6.1–6.5): changes_since filters & last_claude_session,
// list_pending_cards, proposal day-shift rebase, urgent Expo push (with/without
// push_tokens), persistent handoff queue states, and board section merging.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { EMPTY_CHECKIN_PROPOSAL, type CheckinProposal } from '../_shared/contracts/assistant.contract.ts';
import { formatProposalAge, proposalAgeHours, rebaseCheckinProposal } from '../_shared/domain/card-rebase.ts';
import { addDays, isoWeekday } from '../_shared/domain/dates.ts';
import { normaliseHandoffCode } from '../_shared/domain/outside-ai.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { McpStore } from './store.ts';
import {
  filterPendingCards,
  formatChangeEventRows,
  formatStudentAnswer,
  mergeBoardUpdate,
  parseStoredSections,
  sendUrgentQuestionPush,
} from './tools-autonomous.ts';
import { toolByName } from './tools.ts';

// ---------------------------------------------------------------------------
// Minimal in-memory Supabase stub for McpStore unit tests
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;

function makeFakeService(tables: Record<string, Row[]>): TypedClient {
  const from = (tableName: string) => {
    const getRows = () => {
      if (!tables[tableName]) tables[tableName] = [];
      return tables[tableName]!;
    };
    const filters: ((row: Row) => boolean)[] = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitN: number | null = null;
    let mode: 'select' | 'update' | 'upsert' = 'select';
    let patchData: Row | null = null;
    let conflictCol = 'user_id';

    const applyFilters = () => {
      let rows = getRows().filter((r) => filters.every((fn) => fn(r)));
      if (orderCol) {
        const col = orderCol;
        rows = [...rows].sort((a, b) => {
          const av = String(a[col] ?? '');
          const bv = String(b[col] ?? '');
          return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (limitN !== null) rows = rows.slice(0, limitN);
      return rows;
    };

    const runMutation = (): Row[] => {
      if (mode === 'update' && patchData) {
        const matched = applyFilters();
        for (const r of matched) Object.assign(r, patchData);
        return matched;
      }
      if (mode === 'upsert' && patchData) {
        const rows = getRows();
        const keyVal = patchData[conflictCol];
        const idx = rows.findIndex((r) => r[conflictCol] === keyVal);
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...patchData };
          return [rows[idx]!];
        }
        const inserted = { ...patchData };
        rows.push(inserted);
        return [inserted];
      }
      return applyFilters();
    };

    const builder = {
      select(_cols?: string) {
        return builder;
      },
      update(patch: Row) {
        mode = 'update';
        patchData = patch;
        return builder;
      },
      upsert(row: Row, opts?: { onConflict?: string }) {
        mode = 'upsert';
        patchData = row;
        if (opts?.onConflict) conflictCol = opts.onConflict;
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      neq(col: string, val: unknown) {
        filters.push((r) => r[col] !== val);
        return builder;
      },
      not(col: string, op: string, val: unknown) {
        if (op === 'is' && val === null) filters.push((r) => r[col] !== null && r[col] !== undefined);
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return builder;
      },
      limit(n: number) {
        limitN = n;
        return builder;
      },
      maybeSingle() {
        const rows = runMutation();
        return Promise.resolve({ data: rows[0] ?? null, error: null });
      },
      single() {
        const rows = runMutation();
        if (!rows[0]) return Promise.resolve({ data: null, error: { message: 'not found' } });
        return Promise.resolve({ data: rows[0], error: null });
      },
      then(resolve: (value: { data: Row[]; error: null }) => unknown) {
        return Promise.resolve({ data: runMutation(), error: null }).then(resolve);
      },
    };
    return builder;
  };

  return { from } as unknown as TypedClient;
}

// ---------------------------------------------------------------------------
// 6.1 changes_since: schema filters, formatting, and durable last_claude_session
// ---------------------------------------------------------------------------
Deno.test('6.1 changes_since: formats permanent handle refs, deduplicates rows and preserves card ref', () => {
  const events = formatChangeEventRows([
    {
      at: '2026-12-05T10:00:00Z',
      actor: 'student',
      kind: 'card_applied',
      summary: 'Öneri uygulandı',
      row_refs: [
        { prefix: 'T', id: 'b3f91a2c-0000-4000-8000-000000000001' },
        { prefix: 'T', id: 'b3f91a2c-0000-4000-8000-000000000001' },
        { prefix: 'K', id: 'e1112222-0000-4000-8000-000000000002' },
        'Uabcdef12',
      ],
      card_ref: 'msg-1:card-1',
    },
    {
      at: '2026-12-05T09:00:00Z',
      actor: 'claude_scheduled',
      kind: 'note_edited',
      summary: 'Not düzenlendi',
      row_refs: [{ prefix: 'N', id: 'deadbeef-0000-4000-8000-000000000003' }],
      card_ref: null,
    },
  ]);

  assertEquals(events.length, 2);
  assertEquals(events[0], {
    at: '2026-12-05T10:00:00Z',
    actor: 'student',
    kind: 'card_applied',
    summary: 'Öneri uygulandı',
    rows: ['Tb3f91a2c', 'Ke1112222', 'Uabcdef12'],
    card: 'msg-1:card-1',
  });
  assertEquals(events[1], {
    at: '2026-12-05T09:00:00Z',
    actor: 'claude_scheduled',
    kind: 'note_edited',
    summary: 'Not düzenlendi',
    rows: ['Ndeadbeef'],
  });
  assertEquals('card' in events[1]!, false);
});

Deno.test('6.1 changes_since: input schema accepts actor/kinds filters and last_claude_session', () => {
  const def = toolByName('changes_since')!;
  assert(
    def.input.safeParse({
      since: 'last_claude_session',
      actor: ['student', 'tekrar_assistant'],
      kinds: ['card_applied', 'task_completed'],
      limit: 25,
    }).success,
  );
  assertEquals(def.input.safeParse({ since: 'last_claude_session', actor: ['unknown_actor'] }).success, false);
  assertEquals(def.input.safeParse({ since: 'last_claude_session', kinds: ['bogus_kind'] }).success, false);
  assertEquals(def.input.safeParse({ since: 'last_claude_session', limit: 500 }).success, false);
});

Deno.test('6.1 last_claude_session: survives mcp_sessions pruning via durable mcp_last_sessions marker', async () => {
  const userId = 'aaaaaaaa-0000-4000-8000-000000000001';
  const s1 = '11111111-0000-4000-8000-000000000001';
  const s2 = '22222222-0000-4000-8000-000000000002';
  const s3 = '33333333-0000-4000-8000-000000000003';
  const tables: Record<string, Row[]> = {
    mcp_sessions: [
      { id: s1, user_id: userId, connection_id: 'c1', thread_id: null, protocol_version: '2025-11-25', actor_kind: 'claude_chat', actor_label: null, begun_at: null, last_seen_at: '2026-12-04T07:00:00Z' },
      { id: s2, user_id: userId, connection_id: 'c1', thread_id: null, protocol_version: '2025-11-25', actor_kind: 'claude_chat', actor_label: null, begun_at: null, last_seen_at: '2026-12-05T07:00:00Z' },
      { id: s3, user_id: userId, connection_id: 'c1', thread_id: null, protocol_version: '2025-11-25', actor_kind: 'claude_chat', actor_label: null, begun_at: null, last_seen_at: '2026-12-05T09:00:00Z' },
    ],
    mcp_last_sessions: [],
  };

  const store = new McpStore(makeFakeService(tables), userId);

  // Session 1 begins
  const first = await store.beginSession(s1, 'scheduled', 'Sabah planlayıcı');
  assertEquals(first.lastSession, null);
  const s1At = first.session.begunAt!;

  // Prune Session 1 completely from mcp_sessions (simulating 30-day prune)
  tables.mcp_sessions = tables.mcp_sessions!.filter((r) => r.id !== s1);

  // Session 2 calls begin_session -> still sees Session 1's timestamp and label
  const second = await store.beginSession(s2, 'chat', 'Öğle sohbeti');
  assertEquals(second.lastSession?.at, s1At);
  assertEquals(second.lastSession?.kind, 'claude_scheduled');
  assertEquals(second.lastSession?.label, 'Sabah planlayıcı');

  // Calling begin_session again in Session 2 preserves prev = Session 1 (never overwrites prev with itself)
  const secondRepeat = await store.beginSession(s2, 'chat', 'Öğle sohbeti güncel');
  assertEquals(secondRepeat.lastSession?.at, s1At);

  // Session 2 calling changes_since("last_claude_session") gets Session 1's start
  const prevForS2 = await store.lastClaudeSession(s2);
  assertEquals(prevForS2?.at, s1At);
  assertEquals(prevForS2?.kind, 'claude_scheduled');

  // Session 3 calling changes_since("last_claude_session") BEFORE calling begin_session gets Session 2's start
  const prevForS3 = await store.lastClaudeSession(s3);
  assertEquals(prevForS3?.at, secondRepeat.session.begunAt);
  assertEquals(prevForS3?.kind, 'claude_chat');
});

// ---------------------------------------------------------------------------
// 6.2 list_pending_cards & proposal day-shift rebase
// ---------------------------------------------------------------------------
Deno.test('6.2 list_pending_cards: filters by kind and olderThanHours, computes ageHours and expiresAt: null', () => {
  const nowMs = Date.parse('2026-12-05T12:00:00Z');
  const candidates = [
    { card: 'm1:c1', kind: 'plan' as const, label: 'Haftalık plan', createdAt: '2026-12-02T12:00:00Z', actor: 'claude_scheduled' as const },
    { card: 'm2:c2', kind: 'changes' as const, label: 'Yarını boşalt', createdAt: '2026-12-05T10:00:00Z', actor: 'claude_chat' as const },
    { card: 'U12345678', kind: 'school' as const, label: 'Moodle ödev duyurusu', createdAt: '2026-12-04T00:00:00Z', actor: 'system' as const },
    { card: 'Cabcdef01', kind: 'cards' as const, label: 'Carnot tanımı', createdAt: '2026-12-05T11:30:00Z', actor: 'tekrar_assistant' as const },
  ];

  const all = filterPendingCards(candidates, { nowMs });
  assertEquals(all.map((c) => c.card), ['Cabcdef01', 'm2:c2', 'U12345678', 'm1:c1']);
  assertEquals(all.every((c) => c.expiresAt === null), true);
  assertEquals(all.find((c) => c.card === 'm1:c1')?.ageHours, 72);
  assertEquals(all.find((c) => c.card === 'm2:c2')?.ageHours, 2);

  const onlyOld = filterPendingCards(candidates, { olderThanHours: 24, nowMs });
  assertEquals(onlyOld.map((c) => c.card), ['U12345678', 'm1:c1']);

  const onlySchool = filterPendingCards(candidates, { kind: 'school', nowMs });
  assertEquals(onlySchool.map((c) => c.card), ['U12345678']);
});

Deno.test('6.2 day-shift rebase: preserves calendar dates, clamps past targets, preserves recurring weekdays and daysAgo', () => {
  // Proposed on Tuesday 2026-12-01, applied 3 days later on Friday 2026-12-04.
  const reportDate = '2026-12-01';
  const today = '2026-12-04';

  const proposal: CheckinProposal = {
    ...EMPTY_CHECKIN_PROPOSAL,
    taskReschedules: [
      { taskId: 'task-future', dueInDays: 5 }, // Dec 1 + 5 = Dec 6 -> Dec 4 + 2 = Dec 6
      { taskId: 'task-past', dueInDays: 1 }, // Dec 1 + 1 = Dec 2 (past!) -> clamped to 0 (Dec 4)
    ],
    addWork: [
      { kind: 'review', topicIds: ['topic-1'], dueInDays: 4, problemCount: null }, // Dec 1 + 4 = Dec 5 -> Dec 4 + 1 = Dec 5
    ],
    dayClearances: [
      // Recurring Wednesday (Dec 2 = Wed, isoWeekday 3): must stay Wednesday (Dec 9 = Dec 4 + 5)
      { daysAhead: 1, untilDaysAhead: null, spreadFromDaysAhead: null, everyWeek: true, reason: 'Çarşamba lab' },
      // One-off Thursday Dec 3 (now in the past): clamps to 0
      { daysAhead: 2, untilDaysAhead: null, spreadFromDaysAhead: null, everyWeek: false, reason: 'Doktor' },
    ],
    outcomes: [
      {
        taskId: 'task-done',
        outcome: 'completed',
        problemsSolved: 10,
        correctCount: 8,
        daysAgo: 1, // Nov 30 on Dec 1 -> 4 days ago on Dec 4 (still Nov 30)
        correctsEarlierReport: false,
        confidence: 4,
        weakConcept: null,
        weakResolved: false,
        weakDetail: null,
        weakConcrete: false,
      },
    ],
  };

  // Same-day apply: zero shift, zero warnings
  const sameDay = rebaseCheckinProposal(proposal, reportDate, reportDate);
  assertEquals(sameDay.shiftedDays, 0);
  assertEquals(sameDay.clampedCount, 0);
  assertEquals(sameDay.warnings, []);
  assertEquals(sameDay.changes.taskReschedules[0]?.dueInDays, 5);

  // 3-day shift apply
  const shifted = rebaseCheckinProposal(proposal, reportDate, today);
  assertEquals(shifted.shiftedDays, 3);
  assertEquals(shifted.clampedCount, 2); // task-past + one-off dayClearance
  assertEquals(shifted.warnings.length, 1);
  assert(shifted.warnings[0]!.includes('3 gün önce'));

  // Future reschedule preserves exact calendar date (2026-12-06)
  assertEquals(shifted.changes.taskReschedules[0]?.dueInDays, 2);
  assertEquals(addDays(today, shifted.changes.taskReschedules[0]!.dueInDays), addDays(reportDate, 5));

  // Past reschedule clamped to today (0)
  assertEquals(shifted.changes.taskReschedules[1]?.dueInDays, 0);

  // addWork preserves exact calendar date (2026-12-05)
  assertEquals(shifted.changes.addWork[0]?.dueInDays, 1);
  assertEquals(addDays(today, shifted.changes.addWork[0]!.dueInDays), '2026-12-05');

  // Recurring clearance keeps exact weekday (Wednesday = 3)
  const recurringDaysAhead = shifted.changes.dayClearances[0]!.daysAhead;
  assertEquals(isoWeekday(addDays(today, recurringDaysAhead)), isoWeekday(addDays(reportDate, 1)));
  assertEquals(recurringDaysAhead, 5);

  // One-off past clearance clamped to 0
  assertEquals(shifted.changes.dayClearances[1]?.daysAhead, 0);

  // Historical daysAgo shifted backward so date stays Nov 30
  assertEquals(shifted.changes.outcomes?.[0]?.daysAgo, 4);
  assertEquals(addDays(today, -(shifted.changes.outcomes?.[0]?.daysAgo ?? 0)), '2026-11-30');
});

Deno.test('6.2 proposal age formatting: produces Turkish age labels (never expiry countdowns)', () => {
  const nowMs = Date.parse('2026-12-05T12:00:00Z');
  assertEquals(proposalAgeHours('2026-12-02T12:00:00Z', nowMs), 72);
  assertEquals(formatProposalAge('2026-12-05T11:59:30Z', nowMs), 'Az önce önerildi');
  assertEquals(formatProposalAge('2026-12-05T11:30:00Z', nowMs), '30 dk önce önerildi');
  assertEquals(formatProposalAge('2026-12-05T07:00:00Z', nowMs), '5 saat önce önerildi');
  assertEquals(formatProposalAge('2026-12-02T12:00:00Z', nowMs), '3 gün önce önerildi');
  assertEquals(formatProposalAge(null, nowMs), 'Öneri bekliyor');
});

// ---------------------------------------------------------------------------
// 6.3 ask_student: urgent push with/without push_tokens + answer formatting
// ---------------------------------------------------------------------------
Deno.test('6.3 urgent push: skips HTTP when not urgent or when push_tokens is empty (badge only)', async () => {
  let fetchCalls = 0;
  const mockFetch = (() => {
    fetchCalls++;
    return Promise.resolve(new Response('{}', { status: 200 }));
  }) as unknown as typeof fetch;

  const nonUrgent = await sendUrgentQuestionPush(
    {
      loadTokens: () => Promise.resolve(['ExponentPushToken[abc]']),
      loadExpoAccessToken: () => Promise.resolve(null),
      fetchFn: mockFetch,
    },
    { questions: [{ text: 'Sıradan soru', urgent: false }] },
  );
  assertEquals(nonUrgent, { attempted: false, sent: 0, skippedReason: 'not_urgent' });
  assertEquals(fetchCalls, 0);

  const noTokens = await sendUrgentQuestionPush(
    {
      loadTokens: () => Promise.resolve([]),
      loadExpoAccessToken: () => Promise.resolve('expo-secret'),
      fetchFn: mockFetch,
    },
    { questions: [{ text: 'Acil soru', urgent: true }] },
  );
  assertEquals(noTokens, { attempted: false, sent: 0, skippedReason: 'no_tokens' });
  assertEquals(fetchCalls, 0);
});

Deno.test('6.3 urgent push: sends deduplicated Expo push payload with Vault Bearer token when push_tokens exist', async () => {
  const captured: { url: string; init?: RequestInit }[] = [];
  const mockFetch = ((url: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(url), init });
    return Promise.resolve(new Response('{"data":[]}', { status: 200 }));
  }) as unknown as typeof fetch;

  const result = await sendUrgentQuestionPush(
    {
      loadTokens: () => Promise.resolve(['ExponentPushToken[one]', 'ExponentPushToken[one]', 'ExponentPushToken[two]']),
      loadExpoAccessToken: () => Promise.resolve('vault-expo-token'),
      fetchFn: mockFetch,
    },
    {
      questions: [
        { text: 'Yarınki laboratuvar hâlâ 14:00\'te mi?', urgent: true },
        { text: 'Vize konularına 4. hafta dahil mi?', urgent: true },
      ],
    },
  );

  assertEquals(result, { attempted: true, sent: 2 });
  assertEquals(captured.length, 1);
  assertEquals(captured[0]!.url, 'https://exp.host/--/api/v2/push/send');
  const headers = captured[0]!.init?.headers as Record<string, string>;
  assertEquals(headers.Authorization, 'Bearer vault-expo-token');
  const payload = JSON.parse(String(captured[0]!.init?.body)) as Record<string, unknown>[];
  assertEquals(payload.length, 2);
  assertEquals(payload[0]!.to, 'ExponentPushToken[one]');
  assertEquals(payload[0]!.title, 'Claude soruyor');
  assertEquals(payload[0]!.channelId, 'reminders');
  assert(String(payload[0]!.body).includes('(+1 soru daha)'));
  assertEquals(payload[0]!.data, { route: '/' });
});

Deno.test('6.3 formatStudentAnswer: combines option and text cleanly', () => {
  assertEquals(formatStudentAnswer({ answered_option: 'Evet', answer_text: null }), 'Evet');
  assertEquals(formatStudentAnswer({ answered_option: null, answer_text: 'Saat 19:00 uygun' }), 'Saat 19:00 uygun');
  assertEquals(formatStudentAnswer({ answered_option: 'Evet', answer_text: '19:00 sonrası' }), 'Evet — 19:00 sonrası');
  assertEquals(formatStudentAnswer({ answered_option: null, answer_text: '   ' }), null);
});

// ---------------------------------------------------------------------------
// 6.4 Handoff queue states (open -> claimed -> done) & R16 non-expiry
// ---------------------------------------------------------------------------
Deno.test('6.4 handoff states: open_handoff never expires or blocks second session, update_handoff marks done', async () => {
  assertEquals(normaliseHandoffCode('k7m-2qx'), 'K7M2QX');
  assertEquals(normaliseHandoffCode('o1l2ab'), '0112AB');
  assertEquals(normaliseHandoffCode('bad'), null);

  const userId = 'aaaaaaaa-0000-4000-8000-000000000001';
  const tables: Record<string, Row[]> = {
    mcp_handoffs: [
      {
        id: 'h-1',
        user_id: userId,
        code: 'K7M2QX',
        request: 'Termodinamik vize planı hazırla',
        refs: [],
        needs: 'write',
        thread_id: 'th-1',
        session_id: null,
        connection_id: 'conn-1',
        status: 'open',
        claimed_at: null,
        claimed_by_label: null,
        done_summary: null,
        done_at: null,
        // Even with an old expires_at in the past, R16 guarantees it is still readable!
        expires_at: '2025-01-01T00:00:00Z',
        created_at: '2026-12-01T08:00:00Z',
      },
    ],
  };

  const store = new McpStore(makeFakeService(tables), userId);

  // First open claims the handoff
  const first = await store.openHandoff('K7M2QX', 'sess-1', 'conn-1', 'Sabah planlayıcı');
  assert(first);
  assertEquals(first.status, 'claimed');
  assertEquals(first.alreadyClaimedBy, null);
  assertEquals(first.claimedByLabel, 'Sabah planlayıcı');

  // Second open by another session STILL returns full content + alreadyClaimedBy
  const second = await store.openHandoff('K7M2QX', 'sess-2', 'conn-1', 'Öğle sohbeti');
  assert(second);
  assertEquals(second.request, 'Termodinamik vize planı hazırla');
  assertEquals(second.status, 'claimed');
  assertEquals(second.alreadyClaimedBy, 'Sabah planlayıcı');
  assertEquals(second.claimedByLabel, 'Sabah planlayıcı');

  // Mark done with summary
  const done = await store.updateHandoff('K7M2QX', 'done', '4 günlük vize sprinti önizlendi.', 'Sabah planlayıcı', 'sess-1');
  assertEquals(done.status, 'done');
  assertEquals(done.doneSummary, '4 günlük vize sprinti önizlendi.');
  assert(done.doneAt !== null);

  // Re-opening a done handoff still returns full content + done summary
  const third = await store.openHandoff('K7M2QX', 'sess-3', 'conn-1', 'Gece oturumu');
  assert(third);
  assertEquals(third.status, 'done');
  assertEquals(third.doneSummary, '4 günlük vize sprinti önizlendi.');
  assertEquals(third.alreadyClaimedBy, 'Sabah planlayıcı (tamamlandı)');

  // listHandoffs filters by status
  assertEquals((await store.listHandoffs('open')).length, 0);
  assertEquals((await store.listHandoffs('done')).length, 1);
  assertEquals((await store.listHandoffs('all')).length, 1);
});

Deno.test('6.4 open_handoff.plan attaches handoff on CallPlan so spreading preserves it for run()', async () => {
  const userId = 'aaaaaaaa-0000-4000-8000-000000000001';
  const tables: Record<string, Row[]> = {
    mcp_handoffs: [
      {
        id: 'h-2',
        user_id: userId,
        code: 'M4N8PQ',
        request: 'Entropi konusunu özetle',
        refs: [],
        needs: null,
        thread_id: 'th-2',
        session_id: 'sess-old',
        connection_id: 'conn-1',
        status: 'claimed',
        claimed_at: '2026-12-01T08:05:00Z',
        claimed_by_label: 'Sabah Claude',
        done_summary: null,
        done_at: null,
        expires_at: null,
        created_at: '2026-12-01T08:00:00Z',
      },
    ],
  };
  const store = new McpStore(makeFakeService(tables), userId);
  const def = toolByName('open_handoff')!;
  const plan = await def.plan(
    { code: 'M4N8PQ' },
    {
      store,
      session: { id: 'sess-new', actorKind: 'claude_chat', actorLabel: 'Akşam Claude' },
      connection: { id: 'conn-1', name: 'Claude', canWrite: false },
    } as unknown as Parameters<typeof def.plan>[1],
  );
  // index.ts spreads plan into planWithMeta before calling def.run(...)
  const planWithMeta = { ...plan, toolName: def.name, rawArgs: { code: 'M4N8PQ' }, requestId: null };
  assertEquals(planWithMeta.handoff?.code, 'M4N8PQ');
  assertEquals(planWithMeta.handoff?.request, 'Entropi konusunu özetle');
  assertEquals(planWithMeta.handoff?.alreadyClaimedBy, 'Sabah Claude');
  assertEquals(def.writes, false);
});

// ---------------------------------------------------------------------------
// 6.5 Pinned board section merging
// ---------------------------------------------------------------------------
Deno.test('6.5 mergeBoardUpdate: merges sections in place, preserves untouched ones, and synthesizes Markdown', () => {
  const v1 = mergeBoardUpdate(
    { markdown: '', sections: [] },
    {
      sections: [
        { id: 'today', title: 'Bugün', markdown: '- Carnot tekrarı' },
        { id: 'exams', title: 'Sınavlar', markdown: '- ME 202 Vize: 10 gün' },
      ],
    },
  );
  assertEquals(v1.sections.length, 2);
  assert(v1.markdown.includes('## Bugün'));
  assert(v1.markdown.includes('## Sınavlar'));
  assert(v1.markdown.includes('---'));

  // Update only `today` (omitting title inherits existing title) and append `waiting_on_you`
  const v2 = mergeBoardUpdate(v1, {
    sections: [
      { id: 'today', markdown: '- Carnot tamamlandı\n- Entropi başlat' },
      { id: 'waiting_on_you', title: 'Senden beklediklerim', markdown: '- Plan kartını onayla' },
    ],
  });
  assertEquals(v2.sections.map((s) => s.id), ['today', 'exams', 'waiting_on_you']);
  assertEquals(v2.sections[0]?.title, 'Bugün');
  assertEquals(v2.sections[0]?.markdown, '- Carnot tamamlandı\n- Entropi başlat');
  assertEquals(v2.sections[1]?.markdown, '- ME 202 Vize: 10 gün'); // untouched!
  assert(v2.markdown.includes('## Senden beklediklerim'));

  // Explicit markdown overrides synthesized text while preserving merged sections
  const v3 = mergeBoardUpdate(v2, { markdown: '# Özel Pano\nSerbest metin' });
  assertEquals(v3.markdown, '# Özel Pano\nSerbest metin');
  assertEquals(v3.sections.length, 3);

  // parseStoredSections drops malformed rows safely
  assertEquals(
    parseStoredSections([{ id: 'ok', markdown: 'hi' }, { bad: true }, null, { id: '', markdown: 'empty' }]).length,
    1,
  );
});
