import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import {
  AssistantCardSchema,
  AssistantRequestSchema,
  AssistantStepSchema,
  assistantStepFields,
  assistantStepSchemaFor,
  completeAssistantStep,
  DEFAULT_ASSISTANT_CAPABILITIES,
  EMPTY_ASSISTANT_STEP,
  hasTaskChanges,
  parseEach,
  stepNeedsResults,
  TASK_CHANGE_FIELDS,
  ThreadAliasesSchema,
} from './assistant.contract.ts';

const ALL = { write: true, web: true, files: true, mcp: true };

Deno.test('yazma izni kapalıyken şemada değişiklik isteyecek alan yok', () => {
  const fields = assistantStepFields({ capabilities: DEFAULT_ASSISTANT_CAPABILITIES, final: false });
  for (const field of [...TASK_CHANGE_FIELDS, 'planPreviews', 'examScopes', 'examScopeQuestions', 'mistakesToRecord'] as const) {
    assertFalse(fields.includes(field), `${field} salt okunur şemada olmamalı`);
  }
  // Kalıcı hafıza sonraki her istemi etkiler: yazma kapalıyken yazılamaz ve silinemez (R-05).
  for (const field of ['memoriesToSave', 'forgetMemoryIds'] as const) {
    assertFalse(fields.includes(field), `${field} salt okunur şemada olmamalı`);
  }
  // Okumak ve cevap vermek her zaman serbest.
  for (const field of ['reply', 'telemetry', 'quickReplies'] as const) {
    assert(fields.includes(field), `${field} her şemada olmalı`);
  }
  assertFalse(fields.includes('webSearches'));
  assertFalse(fields.includes('materials'));
  assertFalse(fields.includes('mcpCalls'));
});

Deno.test('her şey açıkken şema tam adım şemasının kendisi', () => {
  const fields = assistantStepFields({ capabilities: ALL, final: false });
  assertEquals([...fields].sort(), Object.keys(AssistantStepSchema.shape).sort());
});

Deno.test('son adımda yeni okuma istenemez: model cevap yazmak zorunda', () => {
  const fields = assistantStepFields({ capabilities: ALL, final: true });
  for (const field of ['telemetry', 'webSearches', 'urlReads', 'research', 'mcpCalls'] as const) {
    assertFalse(fields.includes(field), `${field} son adımda olmamalı`);
  }
  assert(fields.includes('reply'));
  assert(fields.includes('planPreviews'));
});

Deno.test('daraltılmış şemayla gelen cevap eksik alanları boş alır', () => {
  const schema = assistantStepSchemaFor({ capabilities: DEFAULT_ASSISTANT_CAPABILITIES, final: true });
  const parsed = schema.parse({
    reply: 'Matematik vizesi için henüz konu kapsamı seçilmemiş [S1].',
    threadTitle: 'Matematik vizesi',
    quickReplies: [],
  });
  const step = completeAssistantStep(parsed);
  assertEquals(step.reply, 'Matematik vizesi için henüz konu kapsamı seçilmemiş [S1].');
  assertEquals(step.taskChangeMode, 'none');
  assertEquals(step.taskReschedules, []);
  assertFalse(stepNeedsResults(step));
  assertFalse(hasTaskChanges(step));
});

Deno.test('okuma isteyen adım bir sonraki adımı bekler', () => {
  const step = completeAssistantStep({
    telemetry: [{ view: 'exam_pace', courseId: null, examId: 'S1', topicId: null, taskId: null, days: null }],
  });
  assert(stepNeedsResults(step));
  assert(stepNeedsResults({ ...EMPTY_ASSISTANT_STEP, webSearches: [{ query: 'Carnot çevrimi verim' }] }));
});

Deno.test('görev değişikliği olan adım tanınır', () => {
  const step = completeAssistantStep({
    taskChangeMode: 'propose',
    backlogActions: [{ action: 'spread' }],
  });
  assert(hasTaskChanges(step));
});

Deno.test('kaydedilmiş kartlardan bozuk olan atlanır, gerisi kalır', () => {
  const cards = parseEach(AssistantCardSchema, [
    { type: 'quick_replies', id: 'c1', replies: [{ label: 'Dağıt', message: 'Geciken işleri 7 güne dağıt' }] },
    { type: 'quick_replies', id: 'c2', replies: [] },
    { type: 'eski_bir_kart', id: 'c3' },
    'kart değil',
  ]);
  assertEquals(cards.length, 1);
  assertEquals(cards[0]?.id, 'c1');
  assertEquals(parseEach(AssistantCardSchema, null), []);
});

Deno.test('soru isteği varsayılanlarıyla okunur', () => {
  const request = AssistantRequestSchema.parse({
    action: 'send',
    threadId: null,
    parentId: null,
    text: '  Son 2 haftadır gidişatım nedir?  ',
    capabilities: DEFAULT_ASSISTANT_CAPABILITIES,
    today: '2026-10-15',
  });
  assert(request.action === 'send');
  assertEquals(request.text, 'Son 2 haftadır gidişatım nedir?');
  assertEquals(request.intent, 'chat');
  assertEquals(request.contextRefs, []);
  assertEquals(request.fileIds, []);
  assertEquals(request.model, null);
  assertEquals(request.examScopeAnswer, null);
});

Deno.test('boş soru ve bilinmeyen eylem reddedilir', () => {
  const base = { threadId: null, parentId: null, capabilities: DEFAULT_ASSISTANT_CAPABILITIES, today: '2026-10-15' };
  assertFalse(AssistantRequestSchema.safeParse({ ...base, action: 'send', text: '   ' }).success);
  assertFalse(AssistantRequestSchema.safeParse({ ...base, action: 'delete_everything', text: 'x' }).success);
});

Deno.test('tutamaç haritası yalnızca bilinen önekleri ve gerçek id\'leri kabul eder', () => {
  const id = '3f2c9a1e-7b4d-4c1a-9e8f-0a1b2c3d4e5f';
  assert(ThreadAliasesSchema.safeParse({ T1: id, K12: id, P3: id, M1: id }).success);
  assertFalse(ThreadAliasesSchema.safeParse({ W1: id }).success, 'web kaynakları tutamaç değildir');
  assertFalse(ThreadAliasesSchema.safeParse({ T0: id }).success);
  assertFalse(ThreadAliasesSchema.safeParse({ T1: 'T1' }).success);
});
