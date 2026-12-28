import { buildCourseProgress, type Verdict } from '@domain/progress';
import { useStudyStyle } from '@entities/profile';
import { useCourseProgress } from '@entities/topic';
import { formatShortDate, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { useCallback, useMemo } from 'react';

export interface ProgressRow {
  id: string;
  courseLabel: string;
  coverage: number;
  coveragePercent: number;
  coverageLabel: string;
  accuracyLabel: string | null;
  examLabel: string | null;
  nextExamId: string | null;
  verdict: Verdict;
  message: string;
}

const verdictRank = (verdict: Verdict): number =>
  verdict === 'behind' ? 0 : verdict === 'unknown' ? 1 : verdict === 'on_track' ? 2 : verdict === 'ahead' ? 3 : 4;

/** Where each course stands against the exam that is coming for it. */
export function useProgressPage() {
  const today = useToday();
  const studyStyle = useStudyStyle();
  const query = useCourseProgress(today);

  const rows = useMemo<ProgressRow[]>(
    () =>
      (query.data ?? [])
        .map((course) => ({ progress: buildCourseProgress(course, today, studyStyle), nextExamId: course.nextExamId }))
        .map(({ progress, nextExamId }) => ({
          id: progress.courseId,
          courseLabel: progress.courseLabel,
          coverage: progress.coverage,
          coveragePercent: Math.round(progress.coverage * 100),
          coverageLabel: `${progress.finishedTopics}/${progress.totalTopics} konu hazır${
            progress.startedTopics > 0 ? ` · ${progress.startedTopics} yarım` : ''
          }`,
          accuracyLabel: progress.accuracyPercent === null ? null : `isabet %${progress.accuracyPercent}`,
          examLabel:
            progress.exam === null
              ? null
              : `${progress.exam.title} · ${formatShortDate(progress.exam.date)} · ${progress.exam.topicsReady}/${
                  progress.exam.topicsInScope
                } hazır`,
          nextExamId,
          verdict: progress.verdict,
          message: progress.message,
        }))
        // The course in trouble goes to the top: that is what the screen is for.
        .sort(
          (a, b) => verdictRank(a.verdict) - verdictRank(b.verdict) || a.courseLabel.localeCompare(b.courseLabel, 'tr'),
        ),
    [query.data, studyStyle, today],
  );

  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);


  return {
    isLoading: query.isPending && query.data === undefined,
    error: query.data === undefined && query.isError ? describeError(query.error) : null,
    retry,
    rows,
  };
}

export type ProgressController = ReturnType<typeof useProgressPage>;
