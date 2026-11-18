import { describe, expect, it } from 'vitest';
import { analyzeCourse, inNumber, suggestionsFor } from './analysis';
import type { PastPaper, PastQuestion } from './past-exam';

const paper = (id: string, year: number | null, status: 'done' | 'running' = 'done'): PastPaper => ({
  attachmentId: id,
  title: `${id}.pdf`,
  courseId: 'k1',
  courseLabel: 'FIZ 102',
  mimeType: 'application/pdf',
  storagePath: null,
  noHandwriting: true,
  createdAt: `2026-10-0${id.slice(-1)}T00:00:00Z`,
  analysis: {
    label: year ? `${year} Vize` : null,
    examKind: 'midterm',
    examYear: year,
    status,
    error: null,
    method: 'text',
    pages: 2,
    questionCount: 0,
    startedAt: null,
    analyzedAt: null,
  },
});

let n = 0;
const question = (attachmentId: string, topicId: string | null, over: Partial<PastQuestion> = {}): PastQuestion => {
  n++;
  return {
    id: `q${n}`,
    attachmentId,
    position: n,
    number: String(n),
    body: 'Soru',
    points: 25,
    kind: 'calculation',
    topicId,
    topicTitle: null,
    concepts: [],
    page: null,
    ...over,
  };
};

const TOPICS = [
  { id: 'gauss', title: 'Gauss yasası', weekNumber: 2, position: 0 },
  { id: 'cap', title: 'Kondansatörler', weekNumber: 4, position: 0 },
  { id: 'intro', title: 'Tanıtım', weekNumber: 1, position: 0 },
];

describe('analyzeCourse', () => {
  const papers = [paper('p1', 2022), paper('p2', 2023), paper('p3', 2024), paper('p4', null, 'running')];
  const questions = [
    question('p1', 'gauss', { concepts: ['Gauss yüzeyi'] }),
    question('p1', 'cap'),
    question('p2', 'gauss', { concepts: ['gauss yüzeyi'] }),
    question('p2', null, { kind: 'proof' }),
    question('p3', 'gauss', { points: 50 }),
    question('p4', 'cap'),
  ];
  const analysis = analyzeCourse(papers, questions, TOPICS);

  it('counts only analysed papers, and how many of them each topic came up in', () => {
    expect(analysis.papers).toBe(3);
    expect(analysis.questions).toBe(5);
    expect(analysis.unassigned).toBe(1);
    expect(analysis.topics.map((topic) => [topic.topicId, topic.papers, topic.questions])).toEqual([
      ['gauss', 3, 3],
      ['cap', 1, 1],
    ]);
    expect(analysis.topics[0]?.paperShare).toBe(1);
    expect(analysis.topics[0]?.pointShare).toBeCloseTo(100 / 150);
    expect(analysis.topics[0]?.lastSeen).toBe('2024 Vize');
  });

  it('names the topics never asked, the kinds and the ideas that come back', () => {
    expect(analysis.untouched.map((topic) => topic.id)).toEqual(['intro']);
    expect(analysis.kinds.map((kind) => [kind.kind, kind.count])).toEqual([
      ['calculation', 4],
      ['proof', 1],
    ]);
    expect(analysis.concepts).toEqual([{ name: 'Gauss yüzeyi', papers: 2, questions: 2 }]);
  });

  it('suggests, and never plans: words and a button', () => {
    const suggestions = suggestionsFor(analysis, new Map([['gauss', { openMistakes: 2, cards: 0, cardRecall: null }]]));
    expect(suggestions.map((suggestion) => suggestion.key)).toEqual(['often-gauss', 'cards-gauss', 'unassigned', 'untouched']);
    expect(suggestions[0]?.title).toBe("Gauss yasası: 3 sınavın 3'ünde çıktı");
    expect(suggestions[0]?.tone).toBe('warning');
    expect(suggestions[0]?.body).toContain('hata defterinde 2 açık kaydın var');
    expect(suggestionsFor(analyzeCourse([], [], TOPICS), new Map())).toEqual([]);
  });
});

describe('inNumber', () => {
  it('hangs the right Turkish suffix on a number', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 40, 100].map(inNumber)).toEqual([
      "1'inde",
      "2'sinde",
      "3'ünde",
      "4'ünde",
      "5'inde",
      "6'sında",
      "7'sinde",
      "8'inde",
      "9'unda",
      "10'unda",
      "20'sinde",
      "40'ında",
      "100'ünde",
    ]);
  });
});
