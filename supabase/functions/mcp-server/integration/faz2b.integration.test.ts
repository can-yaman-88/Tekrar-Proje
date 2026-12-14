// Faz 2b end-to-end integration tests against a live Supabase stack (SARTNAME 6.1–6.5, R16, R17, K3).
// Skipped automatically unless TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY are set.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { Json } from '../../_shared/database.types.ts';
import { addDays } from '../../_shared/domain/dates.ts';
import {
  findHandleByTitle,
  IT_ANON_KEY,
  IT_ENABLED,
  IT_URL,
  llmQueue,
  llmReset,
  McpClient,
  type TestFixture,
  withTestUser,
} from './harness.ts';

async function seedCourseTopic(
  f: TestFixture,
  courseName: string,
  code: string,
  topicTitles: readonly string[],
): Promise<{ courseId: string; topicIds: string[] }> {
  const { data: course, error: cErr } = await f.service
    .from('courses')
    .insert({ user_id: f.userId, name: courseName, code })
    .select('id')
    .single();
  if (cErr) throw new Error(cErr.message);

  const { data: topics, error: tErr } = await f.service
    .from('topics')
    .insert(
      topicTitles.map((title, idx) => ({
        user_id: f.userId,
        course_id: course.id,
        title,
        week_number: idx + 1,
        position: idx,
        in_study_cycle: true,
      })),
    )
    .select('id');
  if (tErr) throw new Error(tErr.message);
  return { courseId: course.id, topicIds: topics.map((t) => t.id) };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// 6.1 & R17: changes_since, student web card apply, durable last_claude_session
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 2b · 6.1 & R17 changes_since: student web card apply logs actor student and last_claude_session survives pruning',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Termodinamik', 'ME 202', ['Carnot Çevrimi']);
      const topicId = topicIds[0]!;
      const { data: taskRow, error: taskErr } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicId,
          title: 'Carnot vize alıştırması',
          type: 'quiz',
          due_date: f.today,
          estimated_minutes: 30,
          source: 'manual',
        })
        .select('id')
        .single();
      if (taskErr || !taskRow) throw new Error(taskErr?.message ?? 'task insert failed');

      // Session 1 declares itself via begin_session
      const b1 = await f.mcp.callTool('begin_session', { kind: 'scheduled', label: 'Sabah planlayıcı' });
      assertEquals(b1.isError, false, b1.text);
      await sleep(50);

      const state = await f.mcp.callTool('get_state', { full: true });
      const taskHandle = findHandleByTitle(state.text, 'T', 'Carnot vize alıştırması');

      // Session 1 proposes moving the task (+2 days)
      const prop = await f.mcp.callTool('change_tasks', {
        mode: 'propose',
        label: 'Carnot görevini 2 gün ötele',
        taskReschedules: [{ taskId: taskHandle, dueInDays: 2 }],
      });
      assertEquals(prop.isError, false, prop.text);

      // Locate the pending card reference via list_pending_cards
      const pending = await f.mcp.callTool('list_pending_cards', { kind: 'changes' });
      assertEquals(pending.isError, false, pending.text);
      const pendingCards = (pending.structured.cards ?? []) as { card: string; kind: string; label: string }[];
      assertEquals(pendingCards.length, 1);
      const cardRef = pendingCards[0]!.card;
      const [messageId, cardId] = cardRef.split(':');
      assert(messageId && cardId, `Unexpected card ref: ${cardRef}`);

      // R17: Student presses "Uygula" on the web card via assistant-chat card_action using student's own token
      const webRes = await fetch(`${IT_URL}/functions/v1/assistant-chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${f.token}`,
          apikey: IT_ANON_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'card_action',
          messageId,
          cardId,
          op: 'apply',
          today: f.today,
        }),
      });
      const webText = await webRes.text();
      assert(webRes.ok, `assistant-chat card_action failed (${webRes.status}): ${webText}`);

      // Student also completes the task through the app's own set_task_status RPC
      const { error: compErr } = await f.user.rpc('set_task_status', {
        p_task_id: taskRow.id,
        p_status: 'completed',
        p_on: f.today,
      });
      assertEquals(compErr, null);

      // Prune Session 1 completely from mcp_sessions to prove durable last_claude_session marker survives
      assert(f.mcp.sessionId);
      const { error: delSessErr } = await f.service
        .from('mcp_sessions')
        .delete()
        .eq('id', f.mcp.sessionId);
      assertEquals(delSessErr, null);

      // Session 2 starts and asks changes_since("last_claude_session")
      const mcp2 = new McpClient(IT_URL, f.token);
      await mcp2.initialize('tekrar-it-s2');
      const b2 = await mcp2.callTool('begin_session', { kind: 'chat', label: 'Akşam sohbeti' });
      assertEquals(b2.isError, false, b2.text);

      const sinceRes = await mcp2.callTool('changes_since', {
        since: 'last_claude_session',
        actor: ['student'],
      });
      assertEquals(sinceRes.isError, false, sinceRes.text);
      const events = (sinceRes.structured.events ?? []) as {
        at: string;
        actor: string;
        kind: string;
        summary: string;
        rows: string[];
        card?: string;
      }[];
      assert(events.length >= 2, `Expected at least 2 student events, got ${JSON.stringify(events)}`);
      assert(events.every((e) => e.actor === 'student'));

      // R17 assertion: card_applied recorded with actor 'student' and exact card ref
      const cardEvent = events.find((e) => e.kind === 'card_applied' && e.card === cardRef);
      assert(cardEvent, `Expected card_applied for ${cardRef}, got ${JSON.stringify(events)}`);
      assertEquals(cardEvent.actor, 'student');

      // Direct completion recorded with permanent task handle
      const doneEvent = events.find((e) => e.kind === 'task_completed' && e.rows.includes(taskHandle));
      assert(doneEvent, `Expected task_completed with ${taskHandle}, got ${JSON.stringify(events)}`);

      // Filter by kinds: ['card_applied']
      const filtered = await mcp2.callTool('changes_since', {
        since: 'last_claude_session',
        actor: ['student'],
        kinds: ['card_applied'],
      });
      assertEquals(filtered.isError, false, filtered.text);
      const filteredEvents = (filtered.structured.events ?? []) as { kind: string; actor: string }[];
      assert(filteredEvents.length >= 1);
      assert(filteredEvents.every((e) => e.kind === 'card_applied' && e.actor === 'student'));
    });
  },
});

// ---------------------------------------------------------------------------
// 6.2: list_pending_cards, non-expiring proposals, day-shift rebase on apply
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 2b · 6.2 list_pending_cards: cards never expire, age filter works, and aged proposal rebases calendar dates on apply',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Fizik', 'PHYS 101', ['Dinamik']);
      const topicId = topicIds[0]!;
      const { data: tasks, error: tErr } = await f.service
        .from('tasks')
        .insert([
          {
            user_id: f.userId,
            topic_id: topicId,
            title: 'Eski öneri görevi',
            type: 'quiz',
            due_date: f.today,
            estimated_minutes: 25,
            source: 'manual',
          },
          {
            user_id: f.userId,
            topic_id: topicId,
            title: 'Vazgeçilecek öneri görevi',
            type: 'quiz',
            due_date: f.today,
            estimated_minutes: 25,
            source: 'manual',
          },
        ])
        .select('id, title');
      if (tErr || !tasks || tasks.length !== 2) throw new Error(tErr?.message ?? 'seed tasks failed');
      const taskA = tasks.find((t) => t.title === 'Eski öneri görevi')!;

      const state = await f.mcp.callTool('get_state', { full: true });
      const handleA = findHandleByTitle(state.text, 'T', 'Eski öneri görevi');
      const handleB = findHandleByTitle(state.text, 'T', 'Vazgeçilecek öneri görevi');

      // Propose two changes
      const p1 = await f.mcp.callTool('change_tasks', {
        mode: 'propose',
        label: '3 gün önceki öneri',
        taskReschedules: [{ taskId: handleA, dueInDays: 5 }],
      });
      assertEquals(p1.isError, false, p1.text);

      const p2 = await f.mcp.callTool('change_tasks', {
        mode: 'propose',
        label: 'Vazgeçilecek öneri',
        taskReschedules: [{ taskId: handleB, dueInDays: 3 }],
      });
      assertEquals(p2.isError, false, p2.text);

      const allPending = await f.mcp.callTool('list_pending_cards', {});
      assertEquals(allPending.isError, false, allPending.text);
      const cards = (allPending.structured.cards ?? []) as {
        card: string;
        kind: string;
        label: string;
        ageHours: number;
        expiresAt: null;
      }[];
      const card1 = cards.find((c) => c.label === '3 gün önceki öneri');
      const card2 = cards.find((c) => c.label === 'Vazgeçilecek öneri');
      assert(card1 && card2, `Expected both cards, got ${JSON.stringify(cards)}`);
      assertEquals(card1.expiresAt, null);
      assertEquals(card2.expiresAt, null);

      // Age card 1 by 3 days without violating assistant_messages_prepare's immutable
      // created_at guard on UPDATE: insert an aged sibling assistant row (72h old) with
      // reportDate = today - 3 and mark the fresh copy on msg1 dismissed.
      const [msg1Id, card1Id] = card1.card.split(':');
      const { data: msg1, error: msg1Err } = await f.service
        .from('assistant_messages')
        .select('thread_id, parent_id, content, cards, usage, intent')
        .eq('id', msg1Id!)
        .single();
      assertEquals(msg1Err, null);
      assert(msg1);
      const rawCards = (msg1.cards ?? []) as Record<string, unknown>[];
      const agedCards = rawCards.map((c) => {
        if (c.id !== card1Id) return c;
        const prop = c.proposal as Record<string, unknown> | undefined;
        return {
          ...c,
          proposal: prop ? { ...prop, reportDate: addDays(f.today, -3) } : prop,
        };
      });
      const threeDaysAgoIso = new Date(Date.now() - 72 * 3_600_000).toISOString();
      const { data: agedMsg, error: insAgedErr } = await f.service
        .from('assistant_messages')
        .insert({
          user_id: f.userId,
          thread_id: msg1.thread_id,
          parent_id: msg1.parent_id,
          role: 'assistant',
          status: 'complete',
          intent: msg1.intent,
          content: msg1.content,
          cards: agedCards as unknown as Json,
          usage: msg1.usage,
          created_at: threeDaysAgoIso,
        })
        .select('id')
        .single();
      assertEquals(insAgedErr, null);
      assert(agedMsg?.id);
      const dismissedOriginalCards = rawCards.map((c) => (c.id === card1Id ? { ...c, status: 'dismissed' } : c));
      const { error: dismissOrigErr } = await f.service
        .from('assistant_messages')
        .update({ cards: dismissedOriginalCards as unknown as Json })
        .eq('id', msg1Id!);
      assertEquals(dismissOrigErr, null);
      const agedCardRef = `${agedMsg.id}:${card1Id}`;

      // olderThanHours filter picks up only the 72h-old card
      const oldPending = await f.mcp.callTool('list_pending_cards', { olderThanHours: 48 });
      assertEquals(oldPending.isError, false, oldPending.text);
      const oldCards = (oldPending.structured.cards ?? []) as { card: string; ageHours: number }[];
      assertEquals(oldCards.length, 1);
      assertEquals(oldCards[0]!.card, agedCardRef);
      assert(oldCards[0]!.ageHours >= 70);

      // Applying the 3-day-old proposal succeeds (no expiry lock!) and rebases dueInDays 5 -> 2 (exact calendar date)
      const applied = await f.mcp.callTool('press_card_button', { card: agedCardRef, button: 'apply' });
      assertEquals(applied.isError, false, applied.text);
      const warnings = (applied.structured.warnings ?? []) as string[];
      assert(warnings.some((w) => w.includes('3 gün önce')), `Expected rebase warning, got ${JSON.stringify(warnings)}`);

      const { data: movedTask } = await f.service
        .from('tasks')
        .select('due_date')
        .eq('id', taskA.id)
        .single();
      assertEquals(movedTask?.due_date, addDays(f.today, 2));

      // Dismiss card 2 -> list_pending_cards returns empty
      const dismissed = await f.mcp.callTool('press_card_button', { card: card2.card, button: 'dismiss' });
      assertEquals(dismissed.isError, false, dismissed.text);

      const afterPending = await f.mcp.callTool('list_pending_cards', { kind: 'changes' });
      assertEquals(afterPending.isError, false, afterPending.text);
      assertEquals(((afterPending.structured.cards ?? []) as unknown[]).length, 0);
    });
  },
});

// ---------------------------------------------------------------------------
// 6.3: ask_student & list_student_answers (Y<8hex>, student RPC reply)
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 2b · 6.3 ask_student & list_student_answers: permanent Y handle, options and student answer round-trip',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      const { topicIds } = await seedCourseTopic(f, 'Kimya', 'CHEM 101', ['Mol Kavramı']);
      const { data: taskRow } = await f.service
        .from('tasks')
        .insert({
          user_id: f.userId,
          topic_id: topicIds[0]!,
          title: 'Mol alıştırması',
          type: 'quiz',
          due_date: f.today,
          estimated_minutes: 20,
          source: 'manual',
        })
        .select('id')
        .single();
      assert(taskRow?.id);

      const state = await f.mcp.callTool('get_state', { full: true });
      const taskHandle = findHandleByTitle(state.text, 'T', 'Mol alıştırması');

      const asked = await f.mcp.callTool('ask_student', {
        questions: [
          {
            text: 'Yarın akşam 19:00 çalışmaya uygun musun?',
            options: ['Evet', 'Hayır'],
            rows: [taskHandle],
            urgent: true,
          },
        ],
      });
      assertEquals(asked.isError, false, asked.text);
      const ids = (asked.structured.ids ?? []) as string[];
      assertEquals(ids.length, 1);
      assert(/^Y[0-9a-f]{8}$/.test(ids[0]!), `Expected Y<8hex>, got ${ids[0]}`);
      // Fresh user has no push_tokens -> pushNotified is false (badge only)
      assertEquals(asked.structured.pushNotified, false);

      // Visible as open before answering
      const openBefore = await f.mcp.callTool('list_student_answers', { status: 'open' });
      assertEquals(openBefore.isError, false, openBefore.text);
      const openRows = (openBefore.structured.answers ?? []) as { id: string; answer: string | null }[];
      assertEquals(openRows.length, 1);
      assertEquals(openRows[0]!.id, ids[0]);
      assertEquals(openRows[0]!.answer, null);

      // Student reads question through RLS and answers via answer_student_question RPC
      const { data: dbQs, error: qSelErr } = await f.user
        .from('student_questions')
        .select('id, text, urgent');
      assertEquals(qSelErr, null);
      assertEquals(dbQs?.length, 1);
      assertEquals(dbQs?.[0]?.urgent, true);

      const { error: ansErr } = await f.user.rpc('answer_student_question', {
        p_question_id: dbQs![0]!.id,
        p_answered_option: 'Evet',
        p_answer_text: '19:30 gibi başlarım',
      });
      assertEquals(ansErr, null);

      // Next call sees the answer under status: 'answered' and 0 under 'open'
      const answered = await f.mcp.callTool('list_student_answers', { status: 'answered' });
      assertEquals(answered.isError, false, answered.text);
      const ansRows = (answered.structured.answers ?? []) as {
        id: string;
        answer: string | null;
        answeredAt: string | null;
      }[];
      assertEquals(ansRows.length, 1);
      assertEquals(ansRows[0]!.id, ids[0]);
      assertEquals(ansRows[0]!.answer, 'Evet — 19:30 gibi başlarım');
      assert(ansRows[0]!.answeredAt !== null);

      const openAfter = await f.mcp.callTool('list_student_answers', { status: 'open' });
      assertEquals(openAfter.isError, false, openAfter.text);
      assertEquals(((openAfter.structured.answers ?? []) as unknown[]).length, 0);
    });
  },
});

// ---------------------------------------------------------------------------
// 6.4 & R16: persistent handoff queue across two sessions
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 2b · 6.4 & R16 handoffs: never expire, second session reads content with alreadyClaimedBy, update_handoff marks done',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      // Student creates a handoff from Tekrar
      const { data: createdRows, error: hErr } = await f.user.rpc('create_mcp_handoff', {
        p_request: 'Termodinamik 2. hafta konularını 3 güne böl',
        p_refs: [],
        p_needs: 'write',
      });
      assertEquals(hErr, null);
      const created = createdRows?.[0];
      assert(created?.code && created?.handoff_id);

      // Even with an old past expires_at, R16 guarantees it stays readable
      await f.service
        .from('mcp_handoffs')
        .update({ expires_at: new Date(Date.now() - 7 * 86_400_000).toISOString() })
        .eq('id', created.handoff_id);

      // Session 1 lists open handoffs and claims it
      await f.mcp.callTool('begin_session', { kind: 'scheduled', label: 'Sabah Claude' });
      const listedOpen = await f.mcp.callTool('list_handoffs', { status: 'open' });
      assertEquals(listedOpen.isError, false, listedOpen.text);
      const openList = (listedOpen.structured.handoffs ?? []) as { code: string; status: string }[];
      assert(openList.some((h) => h.code === created.code && h.status === 'open'));

      const firstOpen = await f.mcp.callTool('open_handoff', { code: created.code });
      assertEquals(firstOpen.isError, false, firstOpen.text);
      assert(firstOpen.text.includes('Termodinamik 2. hafta konularını 3 güne böl'));
      assertEquals(firstOpen.structured.status, 'claimed');
      assertEquals(firstOpen.structured.alreadyClaimedBy, null);

      // Session 2 opens the SAME code -> STILL returns full content + alreadyClaimedBy (R16)
      const mcp2 = new McpClient(IT_URL, f.token);
      await mcp2.initialize('tekrar-it-handoff-s2');
      await mcp2.callTool('begin_session', { kind: 'chat', label: 'Akşam Claude' });

      const secondOpen = await mcp2.callTool('open_handoff', { code: created.code });
      assertEquals(secondOpen.isError, false, secondOpen.text);
      assert(secondOpen.text.includes('Termodinamik 2. hafta konularını 3 güne böl'));
      assertEquals(secondOpen.structured.status, 'claimed');
      assertEquals(secondOpen.structured.alreadyClaimedBy, 'Sabah Claude');

      // Mark handoff done with summary
      const doneRes = await f.mcp.callTool('update_handoff', {
        code: created.code,
        status: 'done',
        summary: '3 günlük plan önizlendi ve kart bırakıldı.',
      });
      assertEquals(doneRes.isError, false, doneRes.text);

      // list_handoffs({ status: 'done' }) + student RLS read show summary
      const doneListRes = await mcp2.callTool('list_handoffs', { status: 'done' });
      assertEquals(doneListRes.isError, false, doneListRes.text);
      const doneList = (doneListRes.structured.handoffs ?? []) as { code: string; doneSummary: string | null }[];
      assertEquals(doneList.length, 1);
      assertEquals(doneList[0]!.code, created.code);
      assertEquals(doneList[0]!.doneSummary, '3 günlük plan önizlendi ve kart bırakıldı.');
    });
  },
});

// ---------------------------------------------------------------------------
// 6.5 & K3: single pinned board across two sessions + write-disabled refusal
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 2b · 6.5 & K3 single board across two sessions with version history, plus WRITE_DISABLED enforcement',
  ignore: !IT_ENABLED,
  async fn() {
    await withTestUser(async (f) => {
      // Initially empty board (version 0)
      const emptyBoard = await f.mcp.callTool('get_board', {});
      assertEquals(emptyBoard.isError, false, emptyBoard.text);
      assertEquals(emptyBoard.structured.version, 0);

      // Session 1 writes v1 with two sections
      await f.mcp.callTool('begin_session', { kind: 'scheduled', label: 'Sabah' });
      const set1 = await f.mcp.callTool('set_board', {
        sections: [
          { id: 'today', title: 'Bugün', markdown: '- Carnot çalış' },
          { id: 'exams', title: 'Sınavlar', markdown: '- ME 202 Vize: 12 gün' },
        ],
      });
      assertEquals(set1.isError, false, set1.text);
      assertEquals(set1.structured.version, 1);

      // Session 2 updates only `today` on the SAME single board -> bumps to v2, preserves `exams`
      const mcp2 = new McpClient(IT_URL, f.token);
      await mcp2.initialize('tekrar-it-board-s2');
      await mcp2.callTool('begin_session', { kind: 'chat', label: 'Akşam' });
      const set2 = await mcp2.callTool('set_board', {
        sections: [{ id: 'today', markdown: '- Carnot bitti, Entropi başla' }],
      });
      assertEquals(set2.isError, false, set2.text);
      assertEquals(set2.structured.version, 2);

      // Session 1 reads the single updated board
      const readBoard = await f.mcp.callTool('get_board', {});
      assertEquals(readBoard.isError, false, readBoard.text);
      assertEquals(readBoard.structured.version, 2);
      const sections = (readBoard.structured.sections ?? []) as { id: string; title?: string; markdown: string }[];
      assertEquals(sections.map((s) => s.id), ['today', 'exams']);
      assertEquals(sections[0]!.markdown, '- Carnot bitti, Entropi başla');
      assertEquals(sections[1]!.markdown, '- ME 202 Vize: 12 gün');

      // Previous version (v1) archived in claude_board_versions and readable by student
      const { data: versions, error: vErr } = await f.user
        .from('claude_board_versions')
        .select('version, actor');
      assertEquals(vErr, null);
      assertEquals(versions?.length, 1);
      assertEquals(versions?.[0]?.version, 1);

      // Seed a handoff to test open_handoff (read-only) vs update_handoff (write) under can_write=false
      const { data: hRows } = await f.user.rpc('create_mcp_handoff', {
        p_request: 'Salt okunur devir testi',
        p_refs: [],
      });
      const handoffCode = hRows![0]!.code;

      // Turn write permission OFF (K3)
      await f.setCanWrite(false);

      // All writing tools of Faz 2b must be refused with WRITE_DISABLED
      for (const [name, args] of [
        ['ask_student', { questions: [{ text: 'Yazma kapalıyken soru' }] }],
        ['update_handoff', { code: handoffCode, status: 'done', summary: 'Yazılamamalı' }],
        ['set_board', { markdown: '# Yazılamamalı' }],
      ] as const) {
        const res = await f.mcp.callTool(name, args as Record<string, unknown>);
        assertEquals(res.isError, true, `${name} should fail when can_write=false`);
        assertEquals(
          (res.structured.error as { code?: string } | undefined)?.code,
          'WRITE_DISABLED',
          `${name} should return WRITE_DISABLED, got ${JSON.stringify(res.structured)}`,
        );
      }

      // All read-only tools of Faz 2b must still work with can_write=false
      for (const [name, args] of [
        ['changes_since', { since: 'last_claude_session' }],
        ['list_pending_cards', {}],
        ['list_student_answers', {}],
        ['list_handoffs', {}],
        ['get_board', {}],
        ['open_handoff', { code: handoffCode }],
      ] as const) {
        const res = await f.mcp.callTool(name, args as Record<string, unknown>);
        assertEquals(res.isError, false, `${name} should remain readable with can_write=false: ${res.text}`);
      }
    });
  },
});

// ---------------------------------------------------------------------------
// 6.1: Claude's own writes carry its session's actor (a scheduled job's check-in)
// ---------------------------------------------------------------------------
Deno.test({
  name: 'Faz 2b · 6.1 a scheduled session\'s checkin apply logs checkin_submitted and the task under claude_scheduled',
  ignore: !IT_ENABLED,
  async fn() {
    await llmReset();
    try {
      await withTestUser(async (f) => {
        const { topicIds } = await seedCourseTopic(f, 'Akışkanlar', 'AKS201', ['Bernoulli']);
        const { data: taskRow, error: taskErr } = await f.service
          .from('tasks')
          .insert({
            user_id: f.userId,
            topic_id: topicIds[0]!,
            title: 'Bernoulli soruları',
            type: 'problem_set',
            due_date: f.today,
            target_count: 10,
            source: 'manual',
          })
          .select('id')
          .single();
        if (taskErr) throw new Error(taskErr.message);

        const begun = await f.mcp.callTool('begin_session', { kind: 'scheduled', label: 'Akşam kontrolü' });
        assertEquals(begun.isError, false);

        const combinedExtraction = JSON.stringify({
          summary: 'Bernoulli soruları bitti (8/10 doğru).',
          taskOutcomes: [
            {
              taskId: 'T1',
              outcome: 'completed',
              problemsSolved: 10,
              correctCount: 8,
              daysAgo: null,
              correctsEarlierReport: false,
              confidence: 4,
              weakConcept: null,
              weakResolved: false,
              weakDetail: null,
              weakConcrete: false,
            },
          ],
          bulkOutcomes: [],
          topicStruggles: [],
          unmatchedMentions: [],
          advancedMaterialTopics: [],
          timeLogs: [],
          mistakeResolutions: [],
          extraWork: [],
          examResults: [],
          attachmentPlacements: [],
          plannedWork: [],
          dayClearances: [],
          reopenedWeekdays: [],
          capacityWaivers: [],
          capacityWaiverRemovals: [],
          dayBudgets: [],
          dayLoads: [],
          courseHolds: [],
          dayTargets: [],
          taskReschedules: [],
          taskBreakdowns: [],
          attachmentTasks: [],
          taskEdits: [],
          taskGroups: [],
          taskUngroups: [],
          daySwaps: [],
          syllabusOrders: [],
          weekTidies: [],
          taskNotes: [],
          taskRemovals: [],
          backlogActions: [],
          examChanges: [],
          examScopes: [],
          examPlans: [],
          priorities: [],
          reminders: [],
          infoRequests: [],
          undoPreviousReport: false,
        });
        await llmQueue([combinedExtraction, combinedExtraction]);

        const applied = await f.mcp.callTool('checkin', {
          text: 'Bugün Bernoulli sorularını bitirdim, 10 soruda 8 doğru yaptım.',
          mode: 'apply',
        });
        assertEquals(applied.isError, false, applied.text);

        const { data: events, error } = await f.service
          .from('change_events')
          .select('actor, kind, row_refs')
          .eq('user_id', f.userId);
        if (error) throw new Error(error.message);
        const submitted = (events ?? []).find((e) => e.kind === 'checkin_submitted');
        assert(submitted, `checkin_submitted missing: ${JSON.stringify(events)}`);
        assertEquals(submitted.actor, 'claude_scheduled');
        const completed = (events ?? []).find((e) => e.kind === 'task_completed');
        assert(completed, `task_completed missing: ${JSON.stringify(events)}`);
        assertEquals(completed.actor, 'claude_scheduled');
        assert(JSON.stringify(completed.row_refs).includes(taskRow!.id));

        const seen = await f.mcp.callTool('changes_since', {
          since: new Date(Date.now() - 3_600_000).toISOString(),
          actor: ['claude_scheduled'],
        });
        assertEquals(seen.isError, false);
        assert(seen.text.includes('checkin_submitted'), seen.text);
      });
    } finally {
      await llmReset();
    }
  },
});
