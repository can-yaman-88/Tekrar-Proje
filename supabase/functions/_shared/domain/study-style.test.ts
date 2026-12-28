import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { StudyStep } from '../contracts/enums.contract.ts';
import { effortOf, stepCopy } from './loop-tasks.ts';
import { buildCourseProgress } from './progress.ts';
import { startAfterLoop } from './spaced-repetition.ts';
import { isLoopFinished, loopFinishedOn, reviewCopy } from './study-loop.ts';
import { creditOf, isStepCovered, ORIGINAL_STYLE, RECOMMENDED_STYLE, STUDY_STYLE, STUDY_STYLES, type StudyStyle } from './study-style.ts';

const STEPS: readonly StudyStep[] = ['concept_note', 'feynman', 'quiz', 'advanced_problems'];

// ---------------------------------------------------------------------------
// The database's copy of the rules. Read from the newest migration that writes
// each function, so a later change in SQL alone is caught here too.
// ---------------------------------------------------------------------------
const MIGRATIONS = new URL('../../../migrations/', import.meta.url);

async function sqlFunction(name: string): Promise<string> {
  const files = [...Deno.readDirSync(MIGRATIONS)].map((entry) => entry.name).filter((file) => file.endsWith('.sql')).sort().reverse();
  for (const file of files) {
    const sql = await Deno.readTextFile(new URL(file, MIGRATIONS));
    const at = sql.search(new RegExp(`create (or replace )?function public\\.${name}\\(`, 'i'));
    if (at === -1) continue;
    return sql.slice(at).split('$$')[1] ?? '';
  }
  throw new Error(`no migration writes public.${name}`);
}

/** Each `case p_style …` of a body, as what it gives a style. */
const casesOf = (body: string): ((style: StudyStyle) => string)[] =>
  [...body.matchAll(/case p_style([\s\S]*?)\bend\b/g)].map(([, inside = '']) => (style) => {
    const branch = new RegExp(`when '${style}'\\s+then([\\s\\S]*?)(?=\\bwhen '|\\belse\\b|$)`).exec(inside) ?? /\belse\b([\s\S]*)$/.exec(inside);
    return (branch?.[1] ?? '').replace(/\s+/g, ' ').trim();
  });

/** A SQL text expression with the topic's title put in. */
const sqlText = (expression: string, title: string): string =>
  [...expression.matchAll(/'((?:[^']|'')*)'|p_topic_title/g)].map(([whole, literal]) => (whole === 'p_topic_title' ? title : (literal ?? '').replace(/''/g, "'"))).join('');

Deno.test('the database finishes a topic by the same steps', async () => {
  const [finished] = casesOf(await sqlFunction('loop_finished_by'));
  for (const style of STUDY_STYLES) {
    const groups = STUDY_STYLE[style].finishing.map((group) =>
      group.length === 1 ? `'${group[0]}' = any (p_steps)` : `p_steps && array[${group.map((step) => `'${step}'`).join(', ')}]`,
    );
    assertEquals(finished!(style), groups.join(' and '), style);
  }
});

Deno.test('the database starts reviews on the same day', async () => {
  const [days, repetitions] = casesOf(await sqlFunction('first_review_of'));
  for (const style of STUDY_STYLES) {
    assertEquals({ days: Number(days!(style)), repetitions: Number(repetitions!(style)) }, STUDY_STYLE[style].firstReview, style);
  }
});

Deno.test('the database words the review task the same way', async () => {
  const [title, instructions, questions, minutes] = casesOf(await sqlFunction('review_task_copy'));
  for (const style of STUDY_STYLES) {
    const copy = reviewCopy('Türev', style);
    assertEquals(sqlText(title!(style), 'Türev'), copy.title);
    assertEquals(sqlText(instructions!(style), 'Türev'), copy.instructions);
    const { targetCount, minutes: length } = effortOf('quiz', true, style);
    assertEquals([questions!(style), minutes!(style)], [String(targetCount), String(length)]);
  }
});

Deno.test('the database takes these styles, and a new account starts with the recommended one', async () => {
  const sql = await Deno.readTextFile(new URL('20261229100000_study_style.sql', MIGRATIONS));
  const list = [...(sql.split('check (study_style in (')[1] ?? '').split('))')[0]!.matchAll(/'([a-z]+)'/g)].map((match) => match[1]);
  assertEquals(list, [...STUDY_STYLES]);
  assert(sql.includes(`alter column study_style set default '${RECOMMENDED_STYLE}'`));
  // Every account from before the choice stays where it is.
  assert(sql.includes(`add column study_style text not null default '${ORIGINAL_STYLE}'`));
});

// ---------------------------------------------------------------------------
// The styles themselves
// ---------------------------------------------------------------------------
Deno.test('her düzen kendi adımlarıyla biter', () => {
  const done: [StudyStyle, StudyStep[], boolean][] = [
    ['standard', ['concept_note'], false],
    ['standard', ['quiz'], false],
    ['standard', ['concept_note', 'quiz'], true],
    // Work done in the original style counts: explaining a topic is studying it.
    ['standard', ['feynman', 'quiz'], true],
    ['feynman', ['concept_note', 'quiz'], false],
    ['feynman', ['feynman', 'quiz'], true],
    ['simple', [], false],
    ['simple', ['advanced_problems'], false],
    ['simple', ['concept_note'], true],
    ['simple', ['quiz'], true],
  ];
  for (const [style, steps, finished] of done) assertEquals(isLoopFinished(steps, style), finished, `${style}: ${steps.join(', ')}`);
});

Deno.test('eski düzende biten konu bitmiş kalır, başka konuya bir şey olmaz', () => {
  assertEquals(isLoopFinished(['concept_note'], 'feynman'), false);
  assertEquals(isLoopFinished(['concept_note'], 'feynman', 'simple'), true);
  // The mark only keeps a topic finished; an unknown one says nothing.
  assertEquals(isLoopFinished(['feynman', 'quiz'], 'feynman', 'simple'), true);
  assertEquals(isLoopFinished(['concept_note'], 'feynman', 'başka'), false);
});

Deno.test('konunun bittiği gün, düzenin istediği son adımın günüdür', () => {
  const first = new Map<StudyStep, string>([['concept_note', '2026-10-01'], ['feynman', '2026-10-03'], ['quiz', '2026-10-05']]);
  assertEquals(loopFinishedOn(first, 'standard'), '2026-10-05');
  assertEquals(loopFinishedOn(first, 'simple'), '2026-10-01');
  assertEquals(loopFinishedOn(new Map([['concept_note', '2026-10-01']]), 'standard'), null);
  assertEquals(loopFinishedOn(new Map([['concept_note', '2026-10-01']]), 'standard', 'simple'), '2026-10-01');
});

Deno.test('ilk tekrar düzenin gününde, kötü geçerse ertesi gün', () => {
  const srs = { easeFactor: 2.5, intervalDays: 0, repetitions: 0 };
  const next = (style: StudyStyle, quality: 1 | 4) => startAfterLoop(srs, quality, '2026-10-05', style).nextReviewOn;
  assertEquals(STUDY_STYLES.map((style) => next(style, 4)), ['2026-10-08', '2026-10-11', '2026-10-07']);
  assertEquals(STUDY_STYLES.map((style) => next(style, 1)), ['2026-10-06', '2026-10-06', '2026-10-06']);
});

Deno.test('bitmiş konu her düzende sınav riskini aynı kadar düşürür', () => {
  for (const style of STUDY_STYLES) assertEquals(creditOf(STEPS, style), 75, style);
  assertEquals(creditOf(['concept_note'], 'simple'), 75);
  assertEquals(creditOf(['concept_note'], 'standard'), 35);
  assertEquals(creditOf(['concept_note'], 'standard', 'simple'), 75);
});

Deno.test('başka düzende yapılan adım, aynı işi gören adımın yerine geçer', () => {
  assertEquals(isStepCovered('standard', 'concept_note', ['feynman']), true);
  assertEquals(isStepCovered('feynman', 'concept_note', ['feynman']), false);
  assertEquals(isStepCovered('standard', 'quiz', ['concept_note', 'feynman']), false);
});

Deno.test('ilk öğrencinin çalışma tarzı yalnızca onu seçene söylenir', () => {
  const own = /feynman|konsept|otomasyon|öğrenme görevi/i;
  for (const style of STUDY_STYLES) {
    const def = STUDY_STYLE[style];
    const words = [
      def.name,
      def.summary,
      def.suits,
      def.sitting.title('Türev'),
      def.sitting.instructions,
      ...Object.values(stepCopy('quiz', 'Türev', { isReview: true, useTeacherMaterial: false, style })),
      ...STEPS.flatMap((step) => {
        const { title, instructions, label, short, tag, sprint } = def.steps[step];
        return [title('Türev'), instructions, label, short, tag, sprint, ...Object.values(stepCopy(step, 'Türev', { isReview: false, useTeacherMaterial: true, style }))];
      }),
    ];
    assertEquals(words.some((word) => own.test(word)), style === 'feynman', style);
  }
});

Deno.test('gidişat konuyu öğrencinin düzenine göre bitmiş sayar', () => {
  const topic = (id: string, over: object = {}) => ({
    id, completedSteps: ['concept_note' as const], finishedOn: null, easeFactor: 2.5, repetitions: 1, nextReviewOn: null,
    recentFailures: 0, lastAccuracy: null, openMistakes: 0, ...over,
  });
  const course = { courseId: 'c1', courseLabel: 'TAR101', topics: [topic('a'), topic('b', { loopStyle: 'simple' })], nextExam: null, accuracy: null };
  assertEquals(STUDY_STYLES.map((style) => buildCourseProgress(course, '2026-10-05', style).finishedTopics), [1, 1, 2]);
});
