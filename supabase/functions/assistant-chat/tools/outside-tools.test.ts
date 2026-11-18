import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { QuizArtifact } from '../../_shared/contracts/assistant.contract.ts';
import { artifactMarkdown, scaledCorrect, scoreQuiz } from '../artifacts.ts';
import { citedSources } from '../citations.ts';
import type { SearchHit } from '../outside/search.ts';
import { cleanQuestions, mixedOrder, questionCount } from './materials.ts';
import { roundRobin } from './research.ts';
import { WebSourceBook } from './web.ts';

const A = 'a0000000-0000-4000-8000-000000000001';
const B = 'a0000000-0000-4000-8000-000000000002';
const C = 'a0000000-0000-4000-8000-000000000003';

Deno.test('soru sayısı türün sınırında kalır', () => {
  assertEquals(questionCount('quiz', null), 10);
  assertEquals(questionCount('quiz', 100), 20);
  assertEquals(questionCount('mixed_set', 2), 6);
  assertEquals(questionCount('formula_sheet', 10), 0);
});

Deno.test('karışık set sırası: her konu oturuma yayılır, aynı konu art arda gelmez', () => {
  const questions = [
    ...Array.from({ length: 3 }, (_, i) => ({ topicId: A, n: `a${i}` })),
    ...Array.from({ length: 2 }, (_, i) => ({ topicId: B, n: `b${i}` })),
    { topicId: C, n: 'c0' },
  ];
  const ordered = mixedOrder(questions, [A, B, C]);
  assertEquals(ordered.length, 6);
  for (let i = 1; i < ordered.length; i++) assert(ordered[i]!.topicId !== ordered[i - 1]!.topicId);
  assertEquals(ordered.filter((q) => q.topicId === A).map((q) => q.n), ['a0', 'a1', 'a2'], 'bir konunun soruları kendi sırasında');
});

Deno.test('yazarın soruları denetlenir: bilinmeyen konu, bozuk şık ve tekrar düşer', () => {
  const topicOf = (handle: string) => ({ K1: A, K2: B }[handle] ?? null);
  const cleaned = cleanQuestions(
    [
      { topicId: 'K1', prompt: 'Carnot verimi nedir?', choices: ['a', 'b', 'c', 'd'], answerIndex: 2, answer: '', explanation: 'x' },
      { topicId: 'K1', prompt: 'Carnot verimi nedir?', choices: ['a', 'b'], answerIndex: 0, answer: 'a', explanation: '' },
      { topicId: 'K9', prompt: 'Uydurma konu sorusu', choices: [], answerIndex: null, answer: 'y', explanation: '' },
      { topicId: 'K2', prompt: 'Şıkkı tutmayan soru', choices: ['a', 'b'], answerIndex: 5, answer: 'açık cevap', explanation: '' },
    ],
    topicOf,
    [A, B],
    10,
  );
  assertEquals(cleaned.length, 2);
  assertEquals(cleaned[0]!.answer, 'c', 'boş cevap doğru şıktan alınır');
  assertEquals(cleaned[1]!.choices, [], 'tutmayan şık açık soruya döner');
  assertEquals(cleaned[1]!.answerIndex, null);
});

const quiz: QuizArtifact = {
  kind: 'quiz',
  id: 'b0000000-0000-4000-8000-000000000001',
  mode: 'mixed_set',
  title: 'Karışık set',
  taskId: null,
  parts: [
    { letter: 'A', topicId: A, title: 'Carnot' },
    { letter: 'B', topicId: B, title: 'Entropi' },
  ],
  sequence: ['A', 'B', 'A'],
  questions: [
    { id: 'q1', topicId: A, letter: 'A', prompt: 'S1', choices: ['x', 'y'], answerIndex: 1, answer: 'y', explanation: '' },
    { id: 'q2', topicId: B, letter: 'B', prompt: 'S2', choices: [], answerIndex: null, answer: 'açık', explanation: '' },
    { id: 'q3', topicId: A, letter: 'A', prompt: 'S3', choices: ['x', 'y'], answerIndex: 0, answer: 'x', explanation: 'neden' },
  ],
  language: 'tr',
  savedAttachmentId: null,
  result: null,
};

Deno.test('puanlama: şık anahtarla, açık soru öğrencinin kararıyla; cevapsız soru yanlış sayılır', () => {
  const result = scoreQuiz(quiz, [
    { questionId: 'q1', choiceIndex: 1, selfCorrect: null },
    { questionId: 'q2', choiceIndex: null, selfCorrect: true },
  ]);
  assertEquals([result.correct, result.total], [2, 3]);
  assertEquals(result.byTopic, [
    { topicId: A, correct: 1, total: 2 },
    { topicId: B, correct: 1, total: 1 },
  ]);
  assertEquals(result.answers.map((answer) => answer.correct), [true, true, false]);
  assertEquals(scaledCorrect(1, 2, 5), 3);
  assertEquals(scaledCorrect(1, 2, null), null);
});

Deno.test('tuval belgesi Markdown olur: sorular, cevap anahtarı, sıra', () => {
  const { markdown, label } = artifactMarkdown(quiz, () => 'Konu');
  assertEquals(label, 'Karışık tekrar seti');
  assert(markdown.includes('**Sıra:** A B A'));
  assert(markdown.includes('## Cevap anahtarı'));
  assert(markdown.includes('3. A) x — neden'));
});

Deno.test('İngilizce belge kendi dilinde başlık alır', () => {
  const { markdown, label } = artifactMarkdown({ ...quiz, language: 'en' }, () => 'Topic');
  assertEquals(label, 'Mixed review set');
  assert(markdown.includes('**Order:** A B A'));
  assert(markdown.includes('## Answer key'));
});

Deno.test('web kaynakları yanıt başına numaralanır, aynı sayfa bir kez; atıflar sırayla okunur', () => {
  const book = new WebSourceBook();
  const hit = (url: string): Pick<SearchHit, 'title' | 'url' | 'site' | 'snippet'> => ({ title: 'T', url, site: 's', snippet: 'x' });
  assertEquals(book.add(hit('https://a.org/x'))?.ref, 'W1');
  assertEquals(book.add(hit('http://www.a.org/x/'))?.ref, 'W1');
  assertEquals(book.add(hit('https://b.org/'))?.ref, 'W2');
  assertEquals(book.add(hit('not a url')), null);
  assertEquals(citedSources('Bkz. [W2], [W1] ve yine [W2]; [W0] değil.'), ['W2', 'W1']);
});

Deno.test('araştırma kaynakları sağlayıcılar arasında sırayla seçilir', () => {
  const hits = (provider: SearchHit['provider'], n: number): SearchHit[] =>
    Array.from({ length: n }, (_, i) => ({ title: `${provider}${i}`, url: `https://${provider}.org/${i}`, site: provider, snippet: '', provider, academic: false }));
  assertEquals(
    roundRobin([hits('wikipedia', 3), hits('openalex', 1), hits('arxiv', 2)], 5).map((hit) => hit.title),
    ['wikipedia0', 'openalex0', 'arxiv0', 'wikipedia1', 'arxiv1'],
  );
});
