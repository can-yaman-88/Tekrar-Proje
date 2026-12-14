import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  NO_SETUP_FACTS,
  parseSetupFacts,
  parseSetupGuide,
  SETUP_STEP_IDS,
  SETUP_STEPS,
  setupProgress,
  setupPromptLines,
  setupShown,
  welcomeShown,
  withSkip,
} from './setup-guide.ts';

Deno.test('every step has its definition, in order', () => {
  assertEquals(
    SETUP_STEPS.map((step) => step.id),
    [...SETUP_STEP_IDS],
  );
});

Deno.test('a new account: nothing done, the first step is next', () => {
  const progress = setupProgress(NO_SETUP_FACTS, { skipped: [], closedAt: null, welcomedAt: null });
  assertEquals(progress.finished, 0);
  assertEquals(progress.complete, false);
  assertEquals(progress.next?.id, 'ai_key');
});

Deno.test('steps tick themselves from the facts; done beats skipped', () => {
  const facts = { ...NO_SETUP_FACTS, aiKey: true, topics: true };
  const progress = setupProgress(facts, { skipped: ['syllabus', 'exams'], closedAt: null, welcomedAt: null });
  const status = Object.fromEntries(progress.steps.map((step) => [step.id, step.status]));
  assertEquals(status.ai_key, 'done');
  assertEquals(status.syllabus, 'done');
  assertEquals(status.exams, 'skipped');
  assertEquals(progress.finished, 3);
  assertEquals(progress.next?.id, 'term_week');
});

Deno.test('the list shows until complete or closed', () => {
  const all = parseSetupFacts(Object.fromEntries(Object.keys(NO_SETUP_FACTS).map((key) => [key, true])));
  const open = { skipped: [], closedAt: null, welcomedAt: null };
  assertEquals(setupShown(setupProgress(NO_SETUP_FACTS, open), open), true);
  assertEquals(setupShown(setupProgress(all, open), open), false);
  const closed = { skipped: [], closedAt: '2026-12-14T10:00:00Z', welcomedAt: null };
  assertEquals(setupShown(setupProgress(NO_SETUP_FACTS, closed), closed), false);
});

Deno.test('stored values are read leniently', () => {
  assertEquals(parseSetupFacts(null), NO_SETUP_FACTS);
  assertEquals(parseSetupFacts({ topics: 'yes', exams: true }).exams, true);
  assertEquals(parseSetupFacts({ topics: 'yes' }).topics, false);
  assertEquals(parseSetupGuide('broken'), { skipped: [], closedAt: null, welcomedAt: null });
  assertEquals(parseSetupGuide({ skipped: ['exams', 'nope', 'exams'], closedAt: 5 }), { skipped: ['exams'], closedAt: null, welcomedAt: null });
});

Deno.test('skipping and taking a skip back', () => {
  const state = withSkip({ skipped: [], closedAt: null, welcomedAt: null }, 'capacity', true);
  assertEquals(state.skipped, ['capacity']);
  assertEquals(withSkip(state, 'capacity', true).skipped, ['capacity']);
  assertEquals(withSkip(state, 'capacity', false).skipped, []);
});

Deno.test('Rehber reads the steps and the next one', () => {
  const lines = setupPromptLines(setupProgress({ ...NO_SETUP_FACTS, aiKey: true }, { skipped: ['exams'], closedAt: null, welcomedAt: null }), {
    skipped: ['exams'],
    closedAt: null,
    welcomedAt: null,
  });
  assertEquals(lines[0], 'kurulum listesi: 2/9 adım bitti');
  assertEquals(lines[1], '- Yapay zekâ anahtarını ekle (Ayarlar › Yapay zekâ anahtarı): yapıldı');
  assert(lines.some((line) => line.endsWith(': atlandı')));
  assertEquals(lines.at(-1), `sıradaki adım: ${SETUP_STEPS[1]!.title}`);
});

Deno.test('the welcome opens once, and never for an account past the list', () => {
  assertEquals(welcomeShown({ skipped: [], closedAt: null, welcomedAt: null }), true);
  assertEquals(welcomeShown({ skipped: [], closedAt: null, welcomedAt: '2026-12-14T10:00:00Z' }), false);
  assertEquals(welcomeShown({ skipped: [], closedAt: '2026-12-14T10:00:00Z', welcomedAt: null }), false);
  assertEquals(parseSetupGuide({ welcomedAt: '2026-12-14T10:00:00Z' }).welcomedAt, '2026-12-14T10:00:00Z');
});
