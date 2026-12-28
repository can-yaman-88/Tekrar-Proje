// What a course's past exams say, counted from their questions: which topics
// come up, in how many of the papers, with how many points; which never do;
// what kind of questions they are; which ideas keep returning. Read on the
// Sınav analizi page only — nothing here schedules anything.
import { PAST_QUESTION_KIND_LABELS, type PastQuestionKind } from '@contracts/past-exam.contract';
import { type PastPaper, type PastQuestion, paperName } from './past-exam';

export interface CourseTopicRef {
  id: string;
  title: string;
  weekNumber: number | null;
  position: number;
}

export interface TopicFrequency {
  topicId: string;
  title: string;
  weekNumber: number | null;
  questions: number;
  /** Papers it appeared in at least once. */
  papers: number;
  /** Of the course's analysed papers. */
  paperShare: number;
  /** Points of its questions; null when the papers print none. */
  points: number | null;
  /** Of all the points printed; null when none are. */
  pointShare: number | null;
  /** The newest paper it appeared in. */
  lastSeen: string | null;
  questionIds: string[];
}

export interface KindShare {
  kind: PastQuestionKind;
  label: string;
  count: number;
  share: number;
}

export interface RecurringConcept {
  name: string;
  papers: number;
  questions: number;
}

export interface CourseAnalysis {
  papers: number;
  questions: number;
  /** Questions without a topic. */
  unassigned: number;
  topics: TopicFrequency[];
  /** Topics of the syllabus no paper asked. */
  untouched: CourseTopicRef[];
  kinds: KindShare[];
  concepts: RecurringConcept[];
}

const fold = (text: string): string => text.toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();

/** Newest first: by year when the papers say it, else by when they were added. */
export function byRecency(a: PastPaper, b: PastPaper): number {
  return (b.analysis?.examYear ?? 0) - (a.analysis?.examYear ?? 0) || b.createdAt.localeCompare(a.createdAt);
}

export function analyzeCourse(
  papers: readonly PastPaper[],
  questions: readonly PastQuestion[],
  topics: readonly CourseTopicRef[],
): CourseAnalysis {
  const done = papers.filter((paper) => paper.analysis?.status === 'done');
  const paperIds = new Set(done.map((paper) => paper.attachmentId));
  const asked = questions.filter((question) => paperIds.has(question.attachmentId));
  const totalPoints = asked.reduce((sum, question) => sum + (question.points ?? 0), 0);
  const recency = [...done].sort(byRecency).map((paper) => paper.attachmentId);
  const nameOf = new Map(done.map((paper) => [paper.attachmentId, paperName(paper)]));

  const rows = new Map<string, { questions: PastQuestion[]; papers: Set<string> }>();
  for (const question of asked) {
    if (!question.topicId) continue;
    const entry = rows.get(question.topicId) ?? { questions: [], papers: new Set<string>() };
    entry.questions.push(question);
    entry.papers.add(question.attachmentId);
    rows.set(question.topicId, entry);
  }
  const topicById = new Map(topics.map((topic) => [topic.id, topic]));
  const frequencies: TopicFrequency[] = [...rows].map(([topicId, entry]) => {
    const topic = topicById.get(topicId);
    const points = entry.questions.reduce((sum, question) => sum + (question.points ?? 0), 0);
    const newest = recency.find((id) => entry.papers.has(id)) ?? null;
    return {
      topicId,
      title: topic?.title ?? entry.questions[0]?.topicTitle ?? 'Konu',
      weekNumber: topic?.weekNumber ?? null,
      questions: entry.questions.length,
      papers: entry.papers.size,
      paperShare: done.length === 0 ? 0 : entry.papers.size / done.length,
      points: totalPoints > 0 ? points : null,
      pointShare: totalPoints > 0 ? points / totalPoints : null,
      lastSeen: newest ? (nameOf.get(newest) ?? null) : null,
      questionIds: entry.questions.map((question) => question.id),
    };
  });
  frequencies.sort((a, b) => b.papers - a.papers || b.questions - a.questions || (b.points ?? 0) - (a.points ?? 0) || a.title.localeCompare(b.title, 'tr'));

  const untouched = done.length === 0 ? [] : topics.filter((topic) => !rows.has(topic.id));

  const kindCounts = new Map<PastQuestionKind, number>();
  for (const question of asked) kindCounts.set(question.kind, (kindCounts.get(question.kind) ?? 0) + 1);
  const kinds = [...kindCounts]
    .map(([kind, count]) => ({ kind, label: PAST_QUESTION_KIND_LABELS[kind], count, share: asked.length === 0 ? 0 : count / asked.length }))
    .sort((a, b) => b.count - a.count);

  const conceptRows = new Map<string, { name: string; papers: Set<string>; questions: number }>();
  for (const question of asked) {
    for (const concept of question.concepts) {
      const key = fold(concept);
      if (key.length < 2) continue;
      const entry = conceptRows.get(key) ?? { name: concept.trim(), papers: new Set<string>(), questions: 0 };
      entry.papers.add(question.attachmentId);
      entry.questions++;
      conceptRows.set(key, entry);
    }
  }
  const concepts = [...conceptRows.values()]
    .filter((entry) => entry.papers.size >= 2)
    .map((entry) => ({ name: entry.name, papers: entry.papers.size, questions: entry.questions }))
    .sort((a, b) => b.papers - a.papers || b.questions - a.questions || a.name.localeCompare(b.name, 'tr'))
    .slice(0, 12);

  return {
    papers: done.length,
    questions: asked.length,
    unassigned: asked.filter((question) => !question.topicId).length,
    topics: frequencies,
    untouched,
    kinds,
    concepts,
  };
}

// ---------------------------------------------------------------------------
// Suggestions: what the analysis is worth knowing about, against the
// student's own state. Words and buttons only — none of them plans anything.
// ---------------------------------------------------------------------------

export interface TopicSignals {
  openMistakes: number;
  cards: number;
  /** Recall on learned cards; null when there are no answers yet. */
  cardRecall: number | null;
}

export type SuggestionAction = { kind: 'exam'; topicId: string } | { kind: 'cards'; topicId: string } | { kind: 'assign' } | null;

export interface Suggestion {
  key: string;
  tone: 'info' | 'warning';
  title: string;
  body: string;
  action: SuggestionAction;
}

const pct = (share: number): string => `%${Math.round(share * 100)}`;

const BY_LAST_DIGIT = ['', 'inde', 'sinde', 'ünde', 'ünde', 'inde', 'sında', 'sinde', 'inde', 'unda'];
const BY_TENS = ['', 'unda', 'sinde', 'unda', 'ında', 'sinde', 'ında', 'inde', 'inde', 'ında'];

/** "4'ünde", "2'sinde", "10'unda": a number with the suffix Turkish hangs on it ("… sınavın 4'ünde"). */
export function inNumber(count: number): string {
  const n = Math.abs(Math.round(count));
  const suffix = n === 0 ? 'ında' : n % 10 !== 0 ? BY_LAST_DIGIT[n % 10] : n % 100 !== 0 ? BY_TENS[(n % 100) / 10] : 'ünde';
  return `${n}'${suffix}`;
}

/** `cardsOpen` false: Kartlar is turned off, so missing cards are nothing to suggest. */
export function suggestionsFor(analysis: CourseAnalysis, signals: ReadonlyMap<string, TopicSignals>, cardsOpen = true): Suggestion[] {
  const out: Suggestion[] = [];
  if (analysis.papers === 0) return out;

  for (const topic of analysis.topics.filter((row) => row.papers >= 2 && row.paperShare >= 0.6).slice(0, 3)) {
    const signal = signals.get(topic.topicId);
    const notes = [
      signal && signal.openMistakes > 0 ? `hata defterinde ${signal.openMistakes} açık kaydın var` : null,
      signal && signal.cards > 0 && signal.cardRecall !== null && signal.cardRecall < 0.8 ? `kartlarında hatırlama ${pct(signal.cardRecall)}` : null,
    ].filter(Boolean);
    out.push({
      key: `often-${topic.topicId}`,
      tone: notes.length > 0 ? 'warning' : 'info',
      title: `${topic.title}: ${analysis.papers} sınavın ${inNumber(topic.papers)} çıktı`,
      body:
        `${topic.questions} soru${topic.pointShare !== null ? `, puan payı ${pct(topic.pointShare)}` : ''}.` +
        (notes.length > 0 ? ` Üstelik ${notes.join(', ')}.` : ' Benzer sorularla bir deneme hazırlatabilirsin.'),
      action: { kind: 'exam', topicId: topic.topicId },
    });
  }

  const noCards = (cardsOpen ? analysis.topics : []).filter((row) => row.papers >= 2 && (signals.get(row.topicId)?.cards ?? 0) === 0).slice(0, 2);
  for (const topic of noCards) {
    out.push({
      key: `cards-${topic.topicId}`,
      tone: 'info',
      title: `${topic.title} için hiç kartın yok`,
      body: `Bu konu ${topic.papers} sınavda çıktı. Asistan tanımlardan ve formüllerden kart çıkarabilir; sen onaylarsın.`,
      action: { kind: 'cards', topicId: topic.topicId },
    });
  }

  const [main] = analysis.kinds;
  if (main && analysis.questions >= 6 && main.share >= 0.6 && main.kind !== 'other') {
    out.push({
      key: 'kind',
      tone: 'info',
      title: `Sorular çoğunlukla ${main.label.toLocaleLowerCase('tr')} (${pct(main.share)})`,
      body:
        main.kind === 'calculation'
          ? 'Bu derste sınav çoğunlukla hesap istiyor: tanımdan çok çözümlü soru pratiği işe yarar.'
          : main.kind === 'multiple_choice'
            ? 'Sınavlar çoğunlukla çoktan seçmeli: çeldiricileri tanımak için kısa testler iyi gider.'
            : main.kind === 'proof'
              ? 'Sınavlar çoğunlukla ispat ve türetme istiyor: adımları kendin yazarak çalış.'
              : 'Sınavların tarzını bilmek, hazırlığı ona göre yapmanı sağlar.',
      action: null,
    });
  }

  if (analysis.unassigned > 0) {
    out.push({
      key: 'unassigned',
      tone: 'warning',
      title: `${analysis.unassigned} sorunun konusu belli değil`,
      body: 'Konusunu seçersen sayımlar ve bu öneriler daha doğru olur.',
      action: { kind: 'assign' },
    });
  }

  if (analysis.untouched.length > 0 && analysis.papers >= 2) {
    out.push({
      key: 'untouched',
      tone: 'info',
      title: `${analysis.untouched.length} konu hiçbir eski sınavda çıkmamış`,
      body: `${analysis.untouched
        .slice(0, 4)
        .map((topic) => topic.title)
        .join(', ')}${analysis.untouched.length > 4 ? '…' : ''}. İzlencede oldukları sürece yine de sorulabilirler.`,
      action: null,
    });
  }
  return out.slice(0, 6);
}
