import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { toStrictJsonSchema } from '../_shared/llm/json-schema.ts';
import { CoachBriefingDraftSchema, CoachLabelDraftSchema, CoachQuestionDraftSchema } from '../_shared/contracts/session-coach.contract.ts';
import { assertSchemaIsPortable } from '../_shared/llm/guards.ts';
import {
  briefingPrompt,
  clampSentences,
  cleanBriefing,
  cleanLabel,
  cleanQuestion,
  historyOf,
  labelPrompt,
  questionPrompt,
} from './coach.ts';

import { context, MISTAKE_A, MISTAKE_B, TASK, TOPIC } from './fixtures.ts';

Deno.test('briefingPrompt: handles instead of ids, the student\'s words fenced as data', () => {
  const { prompt, handles } = briefingPrompt(context());
  assertEquals(prompt.includes(MISTAKE_A) || prompt.includes(TASK) || prompt.includes(TOPIC), false);
  assertStringIncludes(prompt, 'STEP: T1 | Sınav');
  assertStringIncludes(prompt, 'TOPIC: K1 | TERM201 Termodinamik › Carnot çevrimi');
  assertStringIncludes(prompt, 'H1 | Carnot verimi | Verimde sıcaklıkları Kelvin yerine Celsius aldım | doğrusu: η = 1 − T2/T1, T Kelvin');
  assertStringIncludes(prompt, 'H2 | - | İzotermal adımda');
  assertStringIncludes(prompt, '<student_words>');
  assertStringIncludes(prompt, '1 earlier task(s) on this topic ran clearly over');
  assertEquals(handles.idOf('H2'), MISTAKE_B);
  assertEquals(handles.idOf('[h1]'), MISTAKE_A);
  assertEquals(handles.idOf('H9'), null);
});

Deno.test('historyOf: open mistakes, weak reviews, overruns and notes with words', () => {
  assertEquals(historyOf(context()), { openMistakes: 2, weakReviews: 1, overruns: 1, notes: 0 });
  const quiet = context({
    mistakes: [],
    reviews: [{ on: '2026-10-18', quality: 5, confidence: 5, correct: 10, attempted: 10 }],
    overruns: 0,
    notes: [{ on: '2026-10-20', body: null, cause: 'distraction', estimate: 30, actual: 50, taskTitle: null }],
  });
  assertEquals(historyOf(quiet), { openMistakes: 0, weakReviews: 0, overruns: 0, notes: 0 });
});

Deno.test('clampSentences: two sentences at most, bracketed handles out, physics left alone', () => {
  assertEquals(
    clampSentences('Verimde T1 ve T2\'yi Kelvin\'e çevir (H1). İşaretleri her satırda kontrol et [H2]. Üçüncü cümle gereksiz.'),
    'Verimde T1 ve T2\'yi Kelvin\'e çevir. İşaretleri her satırda kontrol et.',
  );
  assertEquals(clampSentences('Verim 0.5 çıkmalı. Kontrol et. Fazla.'), 'Verim 0.5 çıkmalı. Kontrol et.');
  const long = clampSentences(`${'çok uzun bir cümle '.repeat(30)}.`, 2, 80);
  assertEquals(long.length <= 80, true);
  assertEquals(long.endsWith('…'), true);
});

Deno.test('cleanBriefing: the note and the entries it is about; nothing usable is null', () => {
  const { handles } = briefingPrompt(context());
  assertEquals(cleanBriefing({ note: 'Kelvin\'e çevirmeden η yazma (H1).', mistakeIds: ['H1', 'H7', 'T1'] }, handles), {
    note: 'Kelvin\'e çevirmeden η yazma.',
    focusMistakeIds: [MISTAKE_A],
  });
  assertEquals(cleanBriefing({ note: '  ', mistakeIds: ['H1'] }, handles), { note: null, focusMistakeIds: [] });
});

Deno.test('questionPrompt: the step, the topic and why — never the mistake book', () => {
  const prompt = questionPrompt(context(), 'overrun', 30, 52);
  assertStringIncludes(prompt, 'STEP: Sınav');
  assertStringIncludes(prompt, 'it ran clearly over its estimate (estimate 30 dk, measured 52 dk)');
  assertEquals(prompt.includes('Kelvin'), false);
  assertEquals(prompt.includes(TASK), false);
});

Deno.test('questionPrompt: the step is named by the student\'s own study style', () => {
  const base = context();
  const studying = { ...base, task: { ...base.task, title: 'Carnot çevrimi: konuyu çalış', type: 'concept_note' as const, source: 'ai_weekly_plan' as const } };
  const other = questionPrompt({ ...studying, studyStyle: 'simple' }, 'overrun', 45, 70);
  assertStringIncludes(other, 'studying the topic in one sitting');
  assertEquals(other.includes('concept page'), false);
  assertStringIncludes(questionPrompt(studying, 'overrun', 45, 70), 'concept page');
});

Deno.test('cleanQuestion: one question, readable at a glance', () => {
  assertEquals(
    cleanQuestion('Seni yavaşlatan Carnot veriminde sıcaklık dönüşümü müydü, yoksa adımları sıralamak mı? Bir cümleyle yaz:'),
    'Seni yavaşlatan Carnot veriminde sıcaklık dönüşümü müydü, yoksa adımları sıralamak mı? Bir cümleyle yaz:',
  );
  assertEquals(cleanQuestion('İşlem adımı mıydı? Yoksa kavramın mantığı mı? Bir cümleyle yaz:'), 'İşlem adımı mıydı? Yoksa kavramın mantığı mı? Bir cümleyle yaz:');
  assertEquals(cleanQuestion('Ne oldu (H1)? Bir cümleyle yaz:'), 'Ne oldu? Bir cümleyle yaz:');
  assertEquals(cleanQuestion('Kelvin hatası yaptın.'), null);
  assertEquals(cleanQuestion(`${'a'.repeat(250)}?`), null);
});

Deno.test('cleanLabel: 2–4 words, no quotes or full stop', () => {
  assertEquals(cleanLabel('"Carnot verim işareti."'), 'Carnot verim işareti');
  assertEquals(cleanLabel('Birim dönüşümü'), 'Birim dönüşümü');
  assertEquals(cleanLabel('Kelvin'), null);
  assertEquals(cleanLabel('Öğrenci verim formülünde sıcaklıkları yanlış birimde aldı'), null);
});

Deno.test('labelPrompt: the sentence goes as data, with the topic', () => {
  const prompt = labelPrompt({ topic: 'Carnot çevrimi', course: 'TERM201', cause: 'procedure', body: 'Kelvin yerine Celsius aldım' });
  assertStringIncludes(prompt, 'CAUSE THEY PICKED: İşlem / formül adımı');
  assertStringIncludes(prompt, '<student_words>\nKelvin yerine Celsius aldım\n</student_words>');
});

Deno.test('the coach\'s schemas pass the portability guard', () => {
  for (const schema of [CoachBriefingDraftSchema, CoachQuestionDraftSchema, CoachLabelDraftSchema]) {
    assertSchemaIsPortable(toStrictJsonSchema(schema));
  }
});
