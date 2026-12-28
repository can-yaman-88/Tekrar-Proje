import { STUDY_STYLE } from '@domain/study-style';
import {
  daysUntil,
  EXAM_KIND_LABEL,
  useApplyCramPlan,
  useApplyExamRetro,
  useExamMode as useExamModeQuery,
  type CramTaskInput,
} from '@entities/exam';
import { useModuleOpen, useProfile, useStudyStyle } from '@entities/profile';
import { taskKeys } from '@entities/task';
import { reviewKeys, topicKeys } from '@entities/topic';
import { mistakeLabel, useTopicMistakesFor } from '@entities/topic-mistake';
import { formatLongDate, todayLocal } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { buildCramPlan, CRAM_WINDOW_DAYS, MASTERY_LABEL, type CramPlan } from '../domain/cram-plan';
import { EXAM_OUTCOME_LABEL, type ExamOutcome } from '../domain/exam-retro';

export interface ReadinessRow {
  id: string;
  title: string;
  masteryLabel: string;
  mastery: 'weak' | 'fair' | 'solid';
  detail: string;
  mistakes: string[];
}

const MAX_SHOWN_MISTAKES = 2;

export interface ExamModeOptions {
  capacityByWeekday?: Readonly<Record<number, number>>;
}

function buildCramTaskPayload(plan: CramPlan): CramTaskInput[] {
  const steps: CramTaskInput[] = plan.days.flatMap((day) =>
    day.items.map((item) => ({
      topic_id: item.topicId,
      type: item.type,
      title: item.title,
      instructions: item.instructions,
      target_count: item.targetCount,
      estimated_minutes: item.estimatedMinutes,
      due_date: item.dueDate,
    })),
  );
  const sets: CramTaskInput[] = plan.mixedSets.flatMap((set) => {
    const id = crypto.randomUUID();
    const lead = set.parts[0];
    if (!lead) return [];
    return [
      {
        id,
        topic_id: lead.topicId,
        type: 'mock_exam' as const,
        title: set.title,
        instructions: set.instructions,
        target_count: null,
        estimated_minutes: set.estimatedMinutes,
        due_date: set.dueDate,
      },
      ...set.parts.map((part) => ({
        id: crypto.randomUUID(),
        parent_id: id,
        topic_id: part.topicId,
        type: 'problem_set' as const,
        title: part.title,
        instructions: part.instructions,
        target_count: part.problems,
        estimated_minutes: part.minutes,
        due_date: set.dueDate,
      })),
    ];
  });
  return [...steps, ...sets];
}

export function useExamModeScreen(examId: string, { capacityByWeekday }: ExamModeOptions = {}) {
  const today = todayLocal();
  const query = useExamModeQuery(examId, today);
  const applyPlan = useApplyCramPlan();
  const applyRetro = useApplyExamRetro();
  // The plan follows the student's own settings: none is shown, let alone written, before they are read.
  const profile = useProfile();
  const settingsKnown = profile.data !== undefined;
  const reviewsOpen = useModuleOpen('spaced_review');
  const studyStyle = useStudyStyle();
  const queryClient = useQueryClient();
  const refreshTasks = useCallback(
    () =>
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: taskKeys.all }),
        queryClient.invalidateQueries({ queryKey: topicKeys.all }),
        queryClient.invalidateQueries({ queryKey: reviewKeys.all }),
      ]),
    [queryClient],
  );

  const [outcome, setOutcome] = useState<ExamOutcome | null>(null);
  const [flagged, setFlagged] = useState<readonly string[]>([]);
  const [note, setNote] = useState('');

  const context = settingsKnown ? (query.data ?? null) : null;
  const failed = [query, profile].find((read) => read.isError && read.data === undefined);
  const topicIds = useMemo(() => (context?.topics ?? []).map((topic) => topic.id), [context]);
  const mistakes = useTopicMistakesFor(topicIds);
  const plan: CramPlan | null = useMemo(() => {
    if (!context) return null;
    return buildCramPlan({
      today,
      examDate: context.exam.examDate,
      topics: context.topics,
      capacityByWeekday,
      committedByDate: context.committedByDate,
      reviewsOpen,
      studyStyle,
    });
  }, [capacityByWeekday, context, reviewsOpen, studyStyle, today]);

  const days = context ? daysUntil(context.exam, today) : 0;

  const readiness: ReadinessRow[] = useMemo(() => {
    const byTopic = new Map<string, string[]>();
    for (const mistake of mistakes.data ?? []) {
      const current = byTopic.get(mistake.topicId) ?? [];
      if (current.length < MAX_SHOWN_MISTAKES) byTopic.set(mistake.topicId, [...current, mistakeLabel(mistake)]);
    }

    const finished = studyStyle === 'feynman' ? 'Döngü bitti' : 'Konu bitti';
    const reviewQuestions = STUDY_STYLE[studyStyle].review.questions;
    return (plan?.readiness ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      mastery: row.mastery,
      masteryLabel: MASTERY_LABEL[row.mastery],
      detail: row.isReview
        ? row.steps.length > 0
          ? `${finished} · ${reviewQuestions === null ? 'kısa tekrar' : `${reviewQuestions} soruluk tekrar`}`
          : finished
        : row.steps.length === 1
          ? '1 adım kaldı'
          : `${row.steps.length} adım kaldı`,
      mistakes: byTopic.get(row.id) ?? [],
    }));
  }, [mistakes.data, plan, studyStyle]);

  const onCreateTasks = useCallback(() => {
    if (!context || !plan) return;
    const tasks = buildCramTaskPayload(plan);
    if (tasks.length === 0) {
      showToast('Eklenecek adım yok.', 'info');
      return;
    }
    applyPlan.mutate(
      { examId: context.exam.id, tasks },
      {
        onSuccess: (result) => {
          refreshTasks();
          const setCount = plan.mixedSets.length;
          showToast(
            `${result.inserted - result.steps} görev eklendi${setCount > 0 ? `; ${setCount} tanesi karışık tekrar seti` : ''}.`,
            'success',
          );
        },
        onError: (error) => showToast(describeError(error).title, 'danger'),
      },
    );
  }, [applyPlan, context, plan, refreshTasks]);

  const onToggleFlag = useCallback((topicId: string) => {
    setFlagged((current) =>
      current.includes(topicId) ? current.filter((id) => id !== topicId) : [...current, topicId],
    );
  }, []);

  const onSubmitRetro = useCallback(() => {
    if (!context || outcome === null) return;
    applyRetro.mutate(
      { examId: context.exam.id, outcome, note: note.trim() || null, flaggedTopicIds: flagged },
      {
        onSuccess: (result) => {
          refreshTasks();
          showToast(
            result.topicsUpdated > 0
              ? `${result.topicsUpdated} konunun tekrar planı güncellendi.`
              : 'Sınav kapatıldı.',
            'success',
          );
        },
        onError: (error) => showToast(describeError(error).title, 'danger'),
      },
    );
  }, [applyRetro, context, flagged, note, outcome, refreshTasks]);

  return {
    isLoading: context === null && !failed,
    error: failed ? describeError(failed.error) : null,
    retry: () => {
      void query.refetch();
      if (!settingsKnown) void profile.refetch();
    },
    header: context
      ? {
          title: context.exam.title,
          course: context.exam.course.code ?? context.exam.course.name,
          kindLabel: EXAM_KIND_LABEL[context.exam.kind],
          dateLabel: formatLongDate(context.exam.examDate),
          countdown:
            days > 0 ? `${days} gün kaldı` : days === 0 ? 'Sınav bugün' : `${Math.abs(days)} gün önceydi`,
          isUrgent: days >= 0 && days <= 3,
        }
      : null,
    courseId: context?.exam.course.id ?? null,
    hasTopics: (context?.topics.length ?? 0) > 0,
    isPast: days < 0 || (days === 0 && context?.exam.reviewedAt !== null),
    isReviewed: context?.exam.reviewedAt != null,
    outOfWindow: days > CRAM_WINDOW_DAYS,
    windowDays: CRAM_WINDOW_DAYS,
    readiness,
    planDays: (plan?.days ?? []).map((day) => ({
      date: day.date,
      label: formatLongDate(day.date),
      minutes: day.minutes,
      items: day.items.map((item) => ({
        key: `${item.topicId}-${item.step}`,
        title: item.title,
        minutes: item.estimatedMinutes,
      })),
      sets: day.sets.map((set) => ({
        key: set.key,
        title: set.title,
        minutes: set.estimatedMinutes,
        legend: set.parts.map((part) => `${part.letter}: ${part.topicTitle} (${part.problems})`).join(' · '),
        sequence: set.sequence.join(' '),
      })),
    })),
    notes: plan?.notes ?? [],
    cramTasks: context?.cramTasks ?? { total: 0, open: 0 },
    isCreating: applyPlan.isPending,
    onCreateTasks,
    retro: {
      outcome,
      setOutcome,
      options: (Object.keys(EXAM_OUTCOME_LABEL) as unknown as string[]).map((value) => ({
        value: Number(value) as ExamOutcome,
        label: EXAM_OUTCOME_LABEL[Number(value) as ExamOutcome],
      })),
      flagged,
      onToggleFlag,
      note,
      setNote,
      topics: context?.topics ?? [],
      isSaving: applyRetro.isPending,
      canSubmit: outcome !== null && !applyRetro.isPending,
      onSubmit: onSubmitRetro,
    },
  };
}

export type ExamModeController = ReturnType<typeof useExamModeScreen>;

