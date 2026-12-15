import { assert, assertEquals } from 'jsr:@std/assert@1';
import { ASSISTANT_SLASH_TEMPLATES } from '../_shared/contracts/assistant.contract.ts';
import { getPrompt, INSTRUCTIONS, listPrompts } from './guide.ts';
import { listedTool, TOOLS, toolByName } from './tools.ts';

Deno.test('every tool is listed once, by a snake_case name, with an object schema and a description', () => {
  const names = TOOLS.map((def) => def.name);
  assertEquals(new Set(names).size, names.length);
  for (const def of TOOLS) {
    assert(/^[a-z][a-z_]{2,40}$/.test(def.name), def.name);
    assert(def.description.length > 40, def.name);
    const listed = listedTool(def);
    assertEquals(listed.inputSchema.type, 'object', def.name);
    assertEquals('$schema' in listed.inputSchema, false, def.name);
    assert(typeof listed.title === 'string' && listed.title.length > 0, def.name);
  }
});

Deno.test('what the study assistant can change, an outside AI can too — and those calls are refused with writing off', () => {
  for (const name of ['preview_plan', 'change_tasks', 'record_task_results', 'checkin', 'manage_exams', 'daily_note', 'manage_topics', 'manage_courses', 'set_exam_scope', 'set_term_week', 'update_mistake_book', 'update_standing_rules', 'update_memories', 'press_card_button', 'submit_quiz_answers', 'save_document', 'record_attempt', 'scan_file', 'render_document', 'upload_file', 'agent_files_write', 'agent_files_edit', 'agent_files_archive', 'create_note', 'manage_cards', 'update_note', 'manage_notes', 'sync_school_updates', 'apply_school_updates', 'dismiss_school_updates', 'manage_schedule', 'calendar_sync', 'set_quiz_settings', 'log_study_time', 'edit_study_session', 'ask_student', 'update_handoff', 'set_board', 'manage_patterns', 'export_pattern_sheet', 'tag_files', 'index_questions', 'set_course_rubric', 'set_topic_briefing', 'compile_exam_pack', 'feynman_review']) {
    assertEquals(toolByName(name)?.writes, true, name);
  }
  assertEquals(toolByName('daily_note')?.readOnlyArgs?.({ action: 'get', date: '2026-12-10', checkPlan: true }), true);
  assertEquals(toolByName('daily_note')?.readOnlyArgs?.({ action: 'create', date: '2026-12-10', checkPlan: true }), false);
  assertEquals(toolByName('feynman_review')?.readOnlyArgs?.({ topic: 'K12345678', explanation: 'x'.repeat(25) }), true);
  assertEquals(toolByName('feynman_review')?.readOnlyArgs?.({ topic: 'K12345678', explanation: 'x'.repeat(25), content: {} }), false);
  assertEquals(toolByName('manage_schedule')?.readOnlyArgs?.({ list: true }), true);
  assertEquals(toolByName('manage_schedule')?.readOnlyArgs?.({ dayWindow: { start: '08:00', end: '22:00' } }), false);
  assertEquals(toolByName('calendar_sync')?.readOnlyArgs?.({ action: 'status' }), true);
  assertEquals(toolByName('calendar_sync')?.readOnlyArgs?.({ action: 'run' }), false);
  assertEquals(toolByName('set_quiz_settings')?.readOnlyArgs?.({}), true);
  assertEquals(toolByName('set_quiz_settings')?.readOnlyArgs?.({ noSubParts: true }), false);
  assert(toolByName('get_state')!.input.safeParse({ sections: ['exams', 'tasks'] }).success);
  assertEquals(toolByName('get_state')!.input.safeParse({ sections: ['invalid'] }).success, false);
  assertEquals(toolByName('begin_session')?.writes, false);
  assertEquals(toolByName('open_handoff')?.writes, false);
  for (const name of ['get_state', 'search', 'read_note', 'read_file', 'read_document', 'list_mistakes', 'list_patterns', 'list_past_questions', 'get_topic_briefing', 'read_telemetry', 'get_quiz_result', 'list_cards', 'list_notes', 'list_school_updates', 'list_study_sessions', 'agent_files_list', 'agent_files_read', 'changes_since', 'list_pending_cards', 'list_student_answers', 'list_handoffs', 'get_board']) {
    assertEquals(toolByName(name)?.annotations.readOnlyHint, true, name);
    assertEquals(toolByName(name)?.writes, false, name);
  }
  assert(INSTRUCTIONS.includes('Handles are permanent across conversations'));
});

Deno.test('a document tool takes its content as the writer\'s own schema, and works without it', () => {
  for (const name of ['create_quiz', 'create_study_material', 'create_flashcards', 'feynman_review']) {
    const def = toolByName(name)!;
    const schema = listedTool(def).inputSchema as unknown as { properties: Record<string, unknown>; required?: string[] };
    assert('content' in schema.properties, name);
    assertEquals(schema.required?.includes('content') ?? false, false, name);
  }
});

Deno.test('task changes take the check-in engine\'s own fields, all of them optional', () => {
  const parsed = toolByName('change_tasks')!.input.safeParse({ mode: 'apply', label: 'Yarını boşalt', dayClearances: [] });
  assert(parsed.success);
  assertEquals(toolByName('change_tasks')!.input.safeParse({ mode: 'now', label: 'x' }).success, false);
});

Deno.test('a step can move alone, and the tools that delete say so to the client', () => {
  assert(toolByName('change_tasks')!.input.safeParse({ mode: 'apply', label: 'Feynman cumaya', stepMoves: [{ taskId: 'T3', dueInDays: 2 }] }).success);
  for (const name of ['manage_cards', 'manage_notes']) assertEquals(toolByName(name)?.annotations.destructiveHint, true, name);
  assert(toolByName('update_standing_rules')!.input.safeParse({ noNewTopicBeforeExam: true }).success);
});

Deno.test('the "/" templates are prompts, with the pick as an argument', () => {
  const prompts = listPrompts();
  for (const template of ASSISTANT_SLASH_TEMPLATES) {
    const prompt = prompts.find((row) => row.name === template.command.slice(1));
    assert(prompt, template.command);
    assertEquals(prompt.arguments.length, template.pick ? 1 : 0);
  }
  const plan = getPrompt('vize-plani', { secim: 'Termodinamik vizesi' });
  assert(plan.messages[0]!.content.text.startsWith('Termodinamik vizesi için sınava kadar'));
  assert(getPrompt('devral', { kod: 'K7M2QX' }).messages[0]!.content.text.includes('K7M2QX'));
});
