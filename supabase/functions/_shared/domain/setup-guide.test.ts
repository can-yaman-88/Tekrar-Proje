import { assertEquals } from 'jsr:@std/assert@1';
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
} from './setup-guide.ts';

const OPEN = { closedAt: null, welcomedAt: null };

Deno.test('every step has its definition, in order', () => {
  assertEquals(
    SETUP_STEPS.map((step) => step.id),
    [...SETUP_STEP_IDS],
  );
});

Deno.test('a new account starts with its courses; the AI key is not a step', () => {
  const progress = setupProgress(NO_SETUP_FACTS);
  assertEquals(progress.finished, 0);
  assertEquals(progress.next?.id, 'courses');
  assertEquals(setupProgress({ ...NO_SETUP_FACTS, aiKey: true }).finished, 0);
});

Deno.test('steps tick themselves from the facts', () => {
  const progress = setupProgress({ ...NO_SETUP_FACTS, courses: true, exams: true });
  assertEquals(progress.steps.map((step) => step.done), [true, false, true, false, false]);
  assertEquals(progress.next?.id, 'topics');
});

Deno.test('Bugün reminds until there is a first plan, or the student closes it', () => {
  assertEquals(setupShown(setupProgress(NO_SETUP_FACTS), OPEN), true);
  // Without exams, say: a plan is what it was for.
  assertEquals(setupShown(setupProgress({ ...NO_SETUP_FACTS, courses: true, plan: true }), OPEN), false);
  assertEquals(setupShown(setupProgress(NO_SETUP_FACTS), { ...OPEN, closedAt: '2026-12-14T10:00:00Z' }), false);
});

Deno.test('stored values are read leniently', () => {
  assertEquals(parseSetupFacts(null), NO_SETUP_FACTS);
  assertEquals(parseSetupFacts({ topics: 'yes', exams: true }).exams, true);
  assertEquals(parseSetupFacts({ topics: 'yes' }).topics, false);
  assertEquals(parseSetupGuide('broken'), OPEN);
  // The earlier nine-step list kept skipped steps too; they no longer matter.
  assertEquals(parseSetupGuide({ skipped: ['exams'], closedAt: 5 }), OPEN);
});

Deno.test('Rehber reads the steps and the next one', () => {
  const lines = setupPromptLines(setupProgress({ ...NO_SETUP_FACTS, courses: true }));
  assertEquals(lines[0], 'ilk kurulum (/hos-geldin): 1/5 adım yapıldı');
  assertEquals(lines[1], '- Derslerini ekle (Dersler › Ders ekle): yapıldı');
  assertEquals(lines.at(-1), 'sıradaki adım: Konularını gir');
  assertEquals(setupPromptLines(setupProgress({ ...NO_SETUP_FACTS, plan: true })), ['ilk kurulum: bitti, ilk planı var']);
});

Deno.test('the first run opens once, and never for an account past it', () => {
  assertEquals(welcomeShown(OPEN), true);
  assertEquals(welcomeShown({ ...OPEN, welcomedAt: '2026-12-14T10:00:00Z' }), false);
  assertEquals(welcomeShown({ ...OPEN, closedAt: '2026-12-14T10:00:00Z' }), false);
});
