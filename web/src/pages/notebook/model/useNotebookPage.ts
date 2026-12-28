import type { IsoDate } from '@contracts/enums.contract';
import { mistakeCardGate } from '@domain/mistake-quality';
import { bySyllabusOrder } from '@domain/syllabus-order';
import { useModuleOpen } from '@entities/profile';
import {
  accuracyLabel,
  latestReviewByTopic,
  memoryOf,
  useRecentReviews,
  useReviewRadar,
  type MemoryState,
  type RadarTopic,
  type ReviewDigest,
} from '@entities/topic';
import { isVagueMistake, useMistakeBook, type TopicMistakeWithContext } from '@entities/topic-mistake';
import { mistakeEntryModel, useMistakeActions, type MistakeEntryModel } from '@features/mistake-book';
import {
  addDays,
  diffInDays,
  formatRelativeDay,
  formatShortDate,
  localDateOf,
  useToday,
} from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

export type NotebookTab = 'reviews' | 'mistakes';
export type BookFilter = 'open' | 'resolved' | 'all';

export interface ReviewRow {
  id: string;
  title: string;
  courseLabel: string;
  weekLabel: string | null;
  /** "2 gün gecikti", "bugün", "3 Eki · 2 gün sonra" */
  dueLabel: string;
  isLate: boolean;
  /** "Son çalışma 27 Eyl (4 gün önce) · güven 4/5 · 8/10 doğru" */
  lastLabel: string;
  /** "6 günlük aralık · 2. başarılı tekrar" */
  scheduleLabel: string;
  memory: MemoryState;
  memoryLabel: string;
  /** Share of the gap already gone, 0…1. */
  elapsed: number;
  elapsedPercent: number;
}

export interface ReviewSection {
  key: 'late' | 'today' | 'week' | 'later';
  title: string;
  rows: ReviewRow[];
}

export interface MistakeGroup {
  topicId: string;
  courseLabel: string;
  topicTitle: string;
  topicWeek: number | null;
  topicPosition: number;
  summary: string;
  entries: MistakeEntryModel[];
}

export interface TopicOption {
  id: string;
  label: string;
  courseLabel: string;
  weekNumber: number | null;
  position: number;
}

/** How far ahead the notebook lists reviews; the radar shows the rest. */
const HORIZON_DAYS = 14;
/** Far enough back to know each topic's last review. */
const HISTORY_DAYS = 180;

function lastReviewLabel(topic: RadarTopic, last: ReviewDigest | undefined, today: IsoDate): string {
  const day = last?.reviewedOn ?? (topic.lastReviewedAt ? localDateOf(topic.lastReviewedAt) : null);
  if (day === null) return 'Henüz çalışılmadı';
  const parts = [`Son çalışma ${formatShortDate(day)} (${formatRelativeDay(day, today)})`];
  if (last?.confidence) parts.push(`güven ${last.confidence}/5`);
  const accuracy = last ? accuracyLabel(last) : null;
  if (accuracy) parts.push(accuracy);
  return parts.join(' · ');
}

function dueLabel(nextReviewOn: IsoDate, today: IsoDate): string {
  const days = diffInDays(today, nextReviewOn);
  if (days < 0) return `${-days} gün gecikti`;
  if (days === 0) return 'bugün';
  if (days === 1) return 'yarın';
  return `${formatShortDate(nextReviewOn)} · ${days} gün sonra`;
}

const entryModel = (entry: TopicMistakeWithContext): MistakeEntryModel => mistakeEntryModel(entry, entry.taskTitle);

const normalize = (text: string) => text.toLocaleLowerCase('tr').trim();

function buildMistakeGroups(
  all: readonly TopicMistakeWithContext[],
  filter: BookFilter,
  course: string | null,
  search: string,
): MistakeGroup[] {
  const query = normalize(search);
  const visible = all.filter((entry) => {
    if (filter === 'open' && entry.resolvedAt !== null) return false;
    if (filter === 'resolved' && entry.resolvedAt === null) return false;
    if (course !== null && entry.courseLabel !== course) return false;
    if (query === '') return true;
    return [entry.body, entry.concept ?? '', entry.topicTitle, entry.courseLabel, entry.taskTitle ?? ''].some(
      (field) => normalize(field).includes(query),
    );
  });

  const byTopic = new Map<string, { group: MistakeGroup; latest: string; open: number; resolved: number }>();
  for (const entry of visible) {
    const current = byTopic.get(entry.topicId) ?? {
      group: {
        topicId: entry.topicId,
        courseLabel: entry.courseLabel,
        topicTitle: entry.topicTitle,
        topicWeek: entry.topicWeek,
        topicPosition: entry.topicPosition,
        summary: '',
        entries: [],
      },
      latest: entry.createdAt,
      open: 0,
      resolved: 0,
    };
    current.group.entries.push(entryModel(entry));
    if (entry.createdAt > current.latest) current.latest = entry.createdAt;
    if (entry.resolvedAt === null) current.open++;
    else current.resolved++;
    byTopic.set(entry.topicId, current);
  }

  return [...byTopic.values()]
    .sort(
      (a, b) =>
        a.group.courseLabel.localeCompare(b.group.courseLabel, 'tr') ||
        bySyllabusOrder(
          { weekNumber: a.group.topicWeek, position: a.group.topicPosition },
          { weekNumber: b.group.topicWeek, position: b.group.topicPosition },
        ),
    )
    .map(({ group, latest, open, resolved }) => ({
      ...group,
      entries: [...group.entries].sort((a, b) => Number(a.isResolved) - Number(b.isResolved)),
      summary: [
        group.topicWeek === null ? null : `${group.topicWeek}. hafta`,
        open > 0 ? `${open} açık` : null,
        resolved > 0 ? `${resolved} çözüldü` : null,
        `son ${formatShortDate(localDateOf(latest))}`,
      ]
        .filter(Boolean)
        .join(' · '),
    }));
}

export function useNotebookPage() {
  const today = useToday();
  const [params, setParams] = useSearchParams();
  // With Aralıklı tekrar turned off the notebook is the mistake book alone.
  const reviewsOpen = useModuleOpen('spaced_review');
  const tab: NotebookTab = params.get('tab') === 'mistakes' || !reviewsOpen ? 'mistakes' : 'reviews';
  const setTab = useCallback(
    (next: NotebookTab) =>
      setParams(
        (current) => {
          const copy = new URLSearchParams(current);
          if (next === 'reviews') copy.delete('tab');
          else copy.set('tab', next);
          return copy;
        },
        { replace: true },
      ),
    [setParams],
  );

  const [filter, setFilter] = useState<BookFilter>('open');
  const [search, setSearch] = useState('');
  const [course, setCourse] = useState<string | null>(null);
  const [addingTopicId, setAddingTopicId] = useState<string | null>(null);
  const [showGlobalComposer, setShowGlobalComposer] = useState(false);

  const book = useMistakeBook(true);
  const radar = useReviewRadar();
  const recent = useRecentReviews(useMemo(() => addDays(today, -HISTORY_DAYS), [today]));
  const actions = useMistakeActions();

  const reviewSections = useMemo<ReviewSection[]>(() => {
    const latest = latestReviewByTopic(recent.data ?? []);
    const horizon = addDays(today, HORIZON_DAYS);
    const weekEnd = addDays(today, 7);
    const rows = (radar.data ?? [])
      .filter((topic) => topic.nextReviewOn !== null && topic.nextReviewOn <= horizon)
      .sort(
        (a, b) =>
          (a.nextReviewOn ?? '').localeCompare(b.nextReviewOn ?? '') ||
          a.easeFactor - b.easeFactor ||
          bySyllabusOrder(a, b),
      )
      .map((topic) => {
        const next = topic.nextReviewOn as IsoDate;
        const memory = memoryOf(topic, today);
        return {
          row: {
            id: topic.id,
            title: topic.title,
            courseLabel: topic.courseLabel,
            weekLabel: topic.weekNumber === null ? null : `${topic.weekNumber}. hafta`,
            dueLabel: dueLabel(next, today),
            isLate: next < today,
            lastLabel: lastReviewLabel(topic, latest.get(topic.id), today),
            scheduleLabel:
              topic.repetitions === 0
                ? `${Math.max(1, topic.intervalDays)} günlük aralık · yeniden başlıyor`
                : `${topic.intervalDays} günlük aralık · ${topic.repetitions}. başarılı tekrar`,
            memory: memory.state,
            memoryLabel: memory.label,
            elapsed: memory.elapsed,
            elapsedPercent: Math.round(memory.elapsed * 100),
          },
          next,
        };
      });

    const sections: ReviewSection[] = [
      { key: 'late', title: 'Geciken', rows: rows.filter((r) => r.next < today).map((r) => r.row) },
      { key: 'today', title: 'Bugün', rows: rows.filter((r) => r.next === today).map((r) => r.row) },
      {
        key: 'week',
        title: 'Bu hafta',
        rows: rows.filter((r) => r.next > today && r.next <= weekEnd).map((r) => r.row),
      },
      { key: 'later', title: 'Sonraki hafta', rows: rows.filter((r) => r.next > weekEnd).map((r) => r.row) },
    ];
    return sections.filter((section) => section.rows.length > 0);
  }, [radar.data, recent.data, today]);

  const reviewCounts = useMemo(() => {
    const count = (key: ReviewSection['key']) => reviewSections.find((s) => s.key === key)?.rows.length ?? 0;
    return { late: count('late'), today: count('today'), week: count('week') };
  }, [reviewSections]);

  const studiedTopics = (radar.data ?? []).filter((topic) => topic.nextReviewOn !== null).length;

  const all = useMemo(() => book.data ?? [], [book.data]);
  const openCount = all.filter((entry) => entry.resolvedAt === null).length;
  const resolvedCount = all.length - openCount;
  // What the check-in once wrote without saying what went wrong: offered for sharpening or deleting.
  const vagueIds = useMemo(() => all.filter((entry) => entry.resolvedAt === null && isVagueMistake(entry)).map((entry) => entry.id), [all]);
  // Open entries concrete enough for a card, and without one yet: "Hataları karta çevir".
  // None with Kartlar turned off.
  const { hasCard } = actions;
  const cardsOpen = useModuleOpen('cards');
  const cardableIds = useMemo(
    () =>
      cardsOpen
        ? all.filter((entry) => entry.resolvedAt === null && !hasCard(entry.id) && mistakeCardGate(entry) === 'ok').map((entry) => entry.id)
        : [],
    [all, cardsOpen, hasCard],
  );

  const courses = useMemo(
    () => [...new Set(all.map((entry) => entry.courseLabel))].sort((a, b) => a.localeCompare(b, 'tr')),
    [all],
  );

  const topicOptions = useMemo<TopicOption[]>(
    () =>
      [...(radar.data ?? [])]
        .sort((a, b) => a.courseLabel.localeCompare(b.courseLabel, 'tr') || bySyllabusOrder(a, b))
        .map((topic) => ({
          id: topic.id,
          label: `${topic.courseLabel} · ${topic.weekNumber ? `${topic.weekNumber}. hf · ` : ''}${topic.title}`,
          courseLabel: topic.courseLabel,
          weekNumber: topic.weekNumber,
          position: topic.position,
        })),
    [radar.data],
  );

  const groups = useMemo(() => buildMistakeGroups(all, filter, course, search), [all, course, filter, search]);

  const queries = [book, radar];
  const failed = queries.find((query) => query.isError && query.data === undefined);
  const { refetch: refetchBook } = book;
  const { refetch: refetchRadar } = radar;
  const { refetch: refetchRecent } = recent;

  const retry = useCallback(() => {
    void refetchBook();
    void refetchRadar();
    void refetchRecent();
  }, [refetchBook, refetchRadar, refetchRecent]);


  return {
    isLoading: queries.some((query) => query.isPending && query.data === undefined),
    error: failed ? describeError(failed.error) : null,
    retry,
    tab,
    onTab: setTab,
    reviews: {
      open: reviewsOpen,
      sections: reviewSections,
      counts: reviewCounts,
      studiedTopics,
    },
    mistakes: {
      groups,
      openCount,
      resolvedCount,
      totalCount: all.length,
      vagueIds,
      cardableIds,
      filter,
      onFilter: setFilter,
      search,
      onSearch: setSearch,
      courses,
      course,
      onCourse: (label: string | null) => setCourse((current) => (current === label ? null : label)),
      actions,
      addingTopicId,
      onStartAdding: (topicId: string) => setAddingTopicId(topicId),
      onStopAdding: () => setAddingTopicId(null),
      topicOptions,
      showGlobalComposer,
      onOpenGlobalComposer: () => setShowGlobalComposer(true),
      onCloseGlobalComposer: () => setShowGlobalComposer(false),
      isFiltered: search.trim() !== '' || course !== null,
      onClearFilters: () => {
        setSearch('');
        setCourse(null);
      },
    },
  };
}

export type NotebookController = ReturnType<typeof useNotebookPage>;


