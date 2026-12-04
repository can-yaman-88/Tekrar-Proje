import { assertEquals } from 'jsr:@std/assert@1';
import {
  checkDailyNotePlan,
  composeDailyNoteWithTemplate,
  dailyNoteBody,
  extractDailyNoteTaskRefs,
  setMarkdownSection,
} from './daily-note.ts';

Deno.test('dailyNoteBody: Asil şablonunun dört bölümünü içerir', () => {
  const body = dailyNoteBody();
  assertEquals(body.includes('## Bugün ne yaptım?'), true);
  assertEquals(body.includes('## Öğrendiklerim'), true);
  assertEquals(body.includes('## Takıldığım yerler'), true);
  assertEquals(body.includes('## Yarın için'), true);
});

Deno.test('setMarkdownSection: yalnızca istenen bölümü değiştirir, diğerleri kalır', () => {
  const initial = dailyNoteBody();
  const updated = setMarkdownSection(initial, 'Yarın için', '- [ ] [T12] Carnot tekrar\n- [ ] [T15] HW2');
  assertEquals(updated.includes('## Bugün ne yaptım?'), true);
  assertEquals(updated.includes('## Öğrendiklerim'), true);
  assertEquals(updated.includes('## Takıldığım yerler'), true);
  assertEquals(updated.includes('## Yarın için\n\n- [ ] [T12] Carnot tekrar\n- [ ] [T15] HW2'), true);
  // Existing default bullet under Yarın için was replaced, not duplicated.
  assertEquals((updated.match(/## Yarın için/g) ?? []).length, 1);
});

Deno.test('setMarkdownSection: "Plan" yoksa en üste, başka yeni başlık yoksa en alta eklenir', () => {
  const initial = dailyNoteBody();
  const withPlan = setMarkdownSection(initial, 'Plan', '- [T1] 09:00 Termo');
  assertEquals(withPlan.startsWith('## Plan\n\n- [T1] 09:00 Termo'), true);
  assertEquals(withPlan.indexOf('## Plan') < withPlan.indexOf('## Bugün ne yaptım?'), true);

  // Updating Plan again replaces it in place at the top.
  const updatedPlan = setMarkdownSection(withPlan, 'Plan', '- [T2] 10:00 Statik');
  assertEquals(updatedPlan.startsWith('## Plan\n\n- [T2] 10:00 Statik'), true);
  assertEquals(updatedPlan.includes('[T1]'), false);
  assertEquals((updatedPlan.match(/## Plan/g) ?? []).length, 1);

  // Non-Plan missing heading is appended at the end.
  const withNotes = setMarkdownSection(updatedPlan, 'Ek notlar', 'Formüllere bak.');
  assertEquals(withNotes.indexOf('## Ek notlar') > withNotes.indexOf('## Yarın için'), true);
  assertEquals(withNotes.includes('Formüllere bak.'), true);
});

Deno.test('composeDailyNoteWithTemplate: plan en üstte, şablon bölümleri yerinde kalır', () => {
  const body = composeDailyNoteWithTemplate('- [T10] Entropi\n- [T11] Carnot');
  assertEquals(body.startsWith('## Plan\n\n- [T10] Entropi\n- [T11] Carnot'), true);
  assertEquals(body.includes('## Bugün ne yaptım?'), true);
  assertEquals(body.includes('## Yarın için'), true);
});

Deno.test('checkDailyNotePlan (R5): taşınmış, tamamlanmış ve silinmiş görevleri uyarır', () => {
  const uuidOk = '11111111-1111-4111-8111-111111111111';
  const uuidMoved = '22222222-2222-4222-8222-222222222222';
  const uuidDone = '33333333-3333-4333-8333-333333333333';
  const uuidMissing = '44444444-4444-4444-8444-444444444444';

  const body = [
    '## Plan',
    '- [T10] Aynı gündeki açık görev',
    '- [T20] Tersinirlik (Cuma\'ya taşınmış)',
    '- [T30] Bitmiş görev',
    `- [[task:${uuidMissing}|Silinen görev]]`,
    '- [T99] Bilinmeyen tutamaç',
  ].join('\n');

  const refs = extractDailyNoteTaskRefs(body);
  assertEquals(refs.length, 5);

  const handleMap: Record<string, string> = {
    T10: uuidOk,
    T20: uuidMoved,
    T30: uuidDone,
  };
  const idToHandle: Record<string, string> = {
    [uuidOk]: 'T10',
    [uuidMoved]: 'T20',
    [uuidDone]: 'T30',
    [uuidMissing]: 'T40',
  };

  const warnings = checkDailyNotePlan({
    noteDate: '2026-12-03',
    body,
    resolveHandle: (h) => handleMap[h] ?? null,
    formatHandle: (id: string) => idToHandle[id] ?? id,
    tasksById: new Map([
      [uuidOk, { id: uuidOk, dueDate: '2026-12-03', status: 'pending' }],
      [uuidMoved, { id: uuidMoved, dueDate: '2026-12-04', status: 'pending' }],
      [uuidDone, { id: uuidDone, dueDate: '2026-12-03', status: 'completed' }],
    ]),
  });

  assertEquals(warnings, [
    { task: 'T20', noteDate: '2026-12-03', taskDay: '2026-12-04', status: 'moved' },
    { task: 'T30', noteDate: '2026-12-03', taskDay: '2026-12-03', status: 'done' },
    { task: 'T40', noteDate: '2026-12-03', taskDay: null, status: 'removed' },
    { task: 'T99', noteDate: '2026-12-03', taskDay: null, status: 'removed' },
  ]);
});
