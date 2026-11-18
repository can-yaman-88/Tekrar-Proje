import { topicIdsInWeeks, useExamTopicIds, useSetExamTopics } from '@entities/exam';
import { topicKeys, useCourseTopics } from '@entities/topic';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { groupByWeek, toggleAll, weeksLabel, type ExamTopicOption } from '../domain/exam-topics';

/** Titles shown before "+N konu daha" while the list is closed. */
const PREVIEW_TOPICS = 6;

const parseOptionalWeek = (value: string): { valid: boolean; week: number | null } => {
  const trimmed = value.trim();
  if (trimmed === '') return { valid: true, week: null };
  if (!/^\d{1,2}$/.test(trimmed)) return { valid: false, week: null };
  const num = Number(trimmed);
  return num >= 1 && num <= 99 ? { valid: true, week: num } : { valid: false, week: null };
};

/**
 * Which topics an exam covers: shown, and set by hand.
 *
 * The exam screen's readiness, its sprint plan and the weekly planner's exam
 * weighting all start from this list; an exam with none plans nothing.
 */
export function useExamTopicsEditor(examId: string, courseId: string) {
  const queryClient = useQueryClient();
  const topicsQuery = useCourseTopics(courseId);
  const linkedQuery = useExamTopicIds(examId);
  const save = useSetExamTopics();
  /** The ticks being edited; null while the list is only shown. */
  const [draft, setDraft] = useState<ReadonlySet<string> | null>(null);
  const [fromWeek, setFromWeek] = useState('');
  const [untilWeek, setUntilWeek] = useState('');
  const [weekRangeError, setWeekRangeError] = useState<string | null>(null);

  const options: ExamTopicOption[] = useMemo(
    () =>
      (topicsQuery.data ?? []).map((topic) => ({
        id: topic.id,
        title: topic.title,
        weekNumber: topic.weekNumber,
        inStudyCycle: topic.inStudyCycle,
      })),
    [topicsQuery.data],
  );
  const linked = useMemo(() => new Set(linkedQuery.data ?? []), [linkedQuery.data]);
  const linkedTopics = options.filter((topic) => linked.has(topic.id));
  const selected = draft ?? linked;

  const onSave = useCallback(() => {
    if (draft === null) return;
    save.mutate(
      { examId, topicIds: [...draft] },
      {
        onSuccess: (count) => {
          setDraft(null);
          setWeekRangeError(null);
          // The course's progress reads which topics each exam covers.
          void queryClient.invalidateQueries({ queryKey: topicKeys.all });
          showToast(count === 0 ? 'Sınavın konuları kaldırıldı.' : `Sınav artık ${count} konuyu kapsıyor.`, 'success');
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  }, [draft, examId, queryClient, save]);

  const onSelectWeekRange = useCallback(() => {
    const fromParsed = parseOptionalWeek(fromWeek);
    const untilParsed = parseOptionalWeek(untilWeek);
    if (!fromParsed.valid || !untilParsed.valid) {
      setWeekRangeError('Hafta 1 ile 99 arasında olmalı.');
      return;
    }
    if (fromParsed.week === null && untilParsed.week === null) {
      setWeekRangeError('İlk veya son haftadan en az birini gir.');
      return;
    }
    if (fromParsed.week !== null && untilParsed.week !== null && untilParsed.week < fromParsed.week) {
      setWeekRangeError('Son hafta ilk haftadan önce olamaz.');
      return;
    }
    setWeekRangeError(null);
    const ids = topicIdsInWeeks(options, fromParsed.week, untilParsed.week);
    setDraft(new Set(ids));
  }, [fromWeek, options, untilWeek]);

  return {
    isLoading: (topicsQuery.isPending && !topicsQuery.data) || (linkedQuery.isPending && !linkedQuery.data),
    error:
      (topicsQuery.isError && !topicsQuery.data) || (linkedQuery.isError && !linkedQuery.data)
        ? describeError(topicsQuery.error ?? linkedQuery.error)
        : null,
    retry: () => {
      void topicsQuery.refetch();
      void linkedQuery.refetch();
    },
    hasCourseTopics: options.length > 0,
    linkedCount: linkedTopics.length,
    summary: {
      weeks: weeksLabel(linkedTopics.map((topic) => topic.weekNumber)),
      titles: linkedTopics.slice(0, PREVIEW_TOPICS).map((topic) => topic.title),
      hiddenCount: Math.max(0, linkedTopics.length - PREVIEW_TOPICS),
    },
    isEditing: draft !== null,
    groups: groupByWeek(options),
    isSelected: (topicId: string) => selected.has(topicId),
    /** all / some / none of a week's topics are ticked. */
    weekState: (topicIds: readonly string[]): 'all' | 'some' | 'none' => {
      const ticked = topicIds.filter((id) => selected.has(id)).length;
      return ticked === 0 ? 'none' : ticked === topicIds.length ? 'all' : 'some';
    },
    selectedCount: selected.size,
    isSaving: save.isPending,
    onStart: () => {
      setWeekRangeError(null);
      setDraft(new Set(linked));
    },
    onCancel: () => {
      setWeekRangeError(null);
      setDraft(null);
    },
    onToggle: (topicId: string) => setDraft((current) => toggleAll(current ?? linked, [topicId])),
    onToggleWeek: (topicIds: readonly string[]) => setDraft((current) => toggleAll(current ?? linked, topicIds)),
    /** Every topic of the course that is studied; out-of-loop rows stay as they are. */
    onSelectAll: () =>
      setDraft((current) => {
        const next = new Set(current ?? linked);
        for (const topic of options) if (topic.inStudyCycle) next.add(topic.id);
        return next;
      }),
    onClear: () => setDraft(new Set()),
    weekRange: {
      fromWeek,
      untilWeek,
      error: weekRangeError,
      onFromWeek: (val: string) => {
        setWeekRangeError(null);
        setFromWeek(val);
      },
      onUntilWeek: (val: string) => {
        setWeekRangeError(null);
        setUntilWeek(val);
      },
      onApplyRange: onSelectWeekRange,
    },
    onSave,
  };
}

export type ExamTopicsEditor = ReturnType<typeof useExamTopicsEditor>;
