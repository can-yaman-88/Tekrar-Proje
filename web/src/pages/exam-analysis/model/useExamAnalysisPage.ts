import { byTopic as recallByTopic, recallOf, useCardReviews, useCards } from '@entities/card';
import {
  analyzeCourse,
  byRecency,
  isAnalyzing,
  paperName,
  type PastPaper,
  type PastQuestion,
  suggestionsFor,
  type TopicSignals,
  useAnalyzePaper,
  usePastExamCourseTopics,
  usePastPapers,
  usePastQuestions,
} from '@entities/past-exam';
import { useModuleOpen } from '@entities/profile';
import { useMistakeBook } from '@entities/topic-mistake';
import { assistantAskPath, type AskRef } from '@shared/config';
import { addDays, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

/** Papers without a course are grouped under this key. */
export const NO_COURSE = 'none';

export type ExamFormat = 'print' | 'quiz';
export type ExamLevel = 'same' | 'harder';

export interface CourseTab {
  key: string;
  label: string;
  papers: number;
}

/** "Q1, Q2 ve Q3". */
export function joinTr(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ve ${items.at(-1)}`;
}

/**
 * The question for the assistant: the picked questions by their tags (Q1, Q2…
 * in the order they were picked — the composer gives them out in that order),
 * how many new ones, printable or solved on the canvas, how hard.
 */
export function examRequestText(picked: number, count: number, format: ExamFormat, level: ExamLevel): string {
  const tags = joinTr(Array.from({ length: picked }, (_, index) => `Q${index + 1}`));
  const kind =
    format === 'print'
      ? `${count} soruluk yazdırılabilir bir deneme sınavı (puanlarıyla ve cevap anahtarıyla)`
      : `${count} soruluk bir mini sınav (burada çözeceğim)`;
  const how = level === 'harder' ? 'aynı konular ve tarz, ama biraz daha zor' : 'aynı konular, aynı tarz ve zorluk';
  return `${tags} ${picked === 1 ? 'soruma' : 'sorularıma'} benzer ${kind} hazırla: ${how}. Soruları kopyalama; yeni verilerle yaz.`;
}

export function useExamAnalysisPage() {
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const papers = usePastPapers();
  const questions = usePastQuestions();
  const analyze = useAnalyzePaper();
  const mistakes = useMistakeBook(false);
  const cards = useCards();
  const reviews = useCardReviews(addDays(today, -60));
  const cardsOpen = useModuleOpen('cards');
  const bookOpen = useModuleOpen('notebook');

  const allPapers = useMemo(() => papers.data ?? [], [papers.data]);
  const allQuestions = useMemo(() => questions.data ?? [], [questions.data]);

  const tabs: CourseTab[] = useMemo(() => {
    const byCourse = new Map<string, CourseTab>();
    for (const paper of allPapers) {
      const key = paper.courseId ?? NO_COURSE;
      const tab = byCourse.get(key) ?? { key, label: paper.courseLabel ?? 'Derssiz', papers: 0 };
      tab.papers++;
      byCourse.set(key, tab);
    }
    return [...byCourse.values()].sort((a, b) => (a.key === NO_COURSE ? 1 : b.key === NO_COURSE ? -1 : b.papers - a.papers || a.label.localeCompare(b.label, 'tr')));
  }, [allPapers]);

  // A question named in the address (an assistant citation) picks its course.
  const focusQuestion = params.get('q');
  const focusPaper = focusQuestion ? (allQuestions.find((question) => question.id === focusQuestion)?.attachmentId ?? null) : null;
  const focusCourse = focusPaper ? (allPapers.find((paper) => paper.attachmentId === focusPaper)?.courseId ?? NO_COURSE) : null;
  const courseKey = params.get('course') ?? focusCourse ?? tabs[0]?.key ?? null;
  const courseId = courseKey && courseKey !== NO_COURSE ? courseKey : null;
  const topics = usePastExamCourseTopics(courseId);

  const coursePapers = useMemo(
    () => allPapers.filter((paper) => (paper.courseId ?? NO_COURSE) === courseKey).sort(byRecency),
    [allPapers, courseKey],
  );
  const paperIds = useMemo(() => new Set(coursePapers.map((paper) => paper.attachmentId)), [coursePapers]);
  const courseQuestions = useMemo(() => allQuestions.filter((question) => paperIds.has(question.attachmentId)), [allQuestions, paperIds]);
  const analysis = useMemo(() => analyzeCourse(coursePapers, courseQuestions, topics.data ?? []), [coursePapers, courseQuestions, topics.data]);

  const signals = useMemo(() => {
    const map = new Map<string, TopicSignals>();
    const recall = recallByTopic(reviews.data ?? []);
    for (const topic of analysis.topics) {
      const topicCards = (cards.data ?? []).filter((card) => card.topicId === topic.topicId && card.status === 'active');
      const tally = recall.get(topic.topicId);
      map.set(topic.topicId, {
        // A closed part is not brought up.
        openMistakes: bookOpen ? (mistakes.data ?? []).filter((mistake) => mistake.topicId === topic.topicId).length : 0,
        cards: topicCards.length,
        cardRecall: tally && cardsOpen ? recallOf(tally) : null,
      });
    }
    return map;
  }, [analysis.topics, bookOpen, cards.data, cardsOpen, mistakes.data, reviews.data]);
  const suggestions = useMemo(() => suggestionsFor(analysis, signals, cardsOpen), [analysis, cardsOpen, signals]);

  // The tray: questions picked across papers, in the order they were picked.
  const [picked, setPicked] = useState<string[]>([]);
  const [count, setCount] = useState<number | null>(null);
  const [format, setFormat] = useState<ExamFormat>('print');
  const [level, setLevel] = useState<ExamLevel>('same');
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const questionById = useMemo(() => new Map(allQuestions.map((question) => [question.id, question])), [allQuestions]);
  const paperById = useMemo(() => new Map(allPapers.map((paper) => [paper.attachmentId, paper])), [allPapers]);
  const pickedQuestions = useMemo(() => picked.flatMap((id) => questionById.get(id) ?? []), [picked, questionById]);

  const toggle = useCallback((id: string) => setPicked((list) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id].slice(0, 20))), []);
  const pickMany = useCallback((ids: readonly string[]) => setPicked((list) => [...list, ...ids.filter((id) => !list.includes(id))].slice(0, 20)), []);

  const examCount = count ?? Math.min(20, Math.max(3, pickedQuestions.length * 2));

  /** The question the assistant gets, with the picked questions pointed at (and the course, when one has no topic). */
  const examAsk = useMemo(() => {
    if (pickedQuestions.length === 0) return null;
    const refs: AskRef[] = pickedQuestions.map((question) => ({ kind: 'question', id: question.id }));
    const courses = new Set(
      pickedQuestions.filter((question) => !question.topicId).flatMap((question) => paperById.get(question.attachmentId)?.courseId ?? []),
    );
    for (const id of courses) refs.push({ kind: 'course', id });
    return { text: examRequestText(pickedQuestions.length, examCount, format, level), refs };
  }, [pickedQuestions, paperById, examCount, format, level]);
  const assistantLink = examAsk ? assistantAskPath(examAsk.text, examAsk.refs, { needs: 'files' }) : null;

  return {
    loading: papers.isPending || questions.isPending,
    error: papers.isError ? describeError(papers.error) : questions.isError ? describeError(questions.error) : null,
    retry: () => {
      void papers.refetch();
      void questions.refetch();
    },
    tabs,
    courseKey,
    courseId,
    selectCourse: (key: string) => setParams(key === tabs[0]?.key && !params.get('q') ? {} : { course: key }, { replace: true }),
    papers: coursePapers,
    analysing: coursePapers.some(isAnalyzing),
    questionsOf: (paper: PastPaper): PastQuestion[] => courseQuestions.filter((question) => question.attachmentId === paper.attachmentId),
    topics: topics.data ?? [],
    analysis,
    suggestions,
    focusQuestion,
    focusPaper,
    analyze: (attachmentId: string) =>
      analyze.mutate(attachmentId, { onError: (error) => showToast(describeError(error).message, 'danger') }),
    onlyUnassigned,
    setOnlyUnassigned,
    tray: {
      picked: pickedQuestions,
      isPicked: (id: string) => picked.includes(id),
      toggle,
      pickMany,
      clear: () => setPicked([]),
      count: examCount,
      setCount: (value: number) => setCount(Math.min(20, Math.max(1, value))),
      format,
      setFormat,
      level,
      setLevel,
      paperOf: (question: PastQuestion) => paperById.get(question.attachmentId) ?? null,
      paperLabel: (question: PastQuestion) => {
        const paper = paperById.get(question.attachmentId);
        return paper ? paperName(paper) : 'Sınav';
      },
      assistantLink,
      /** The same question for an outside AI (MCP). */
      examAsk,
    },
  };
}

export type ExamAnalysisPageModel = ReturnType<typeof useExamAnalysisPage>;
