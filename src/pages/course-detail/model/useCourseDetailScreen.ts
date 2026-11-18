import { useCourse, useDeleteCourse } from '@entities/course';
import { useExamEditor } from '@features/exam-edit';
import { useTopicStudyCycle } from '@features/topic-study-cycle';
import { useTermWeek } from '@features/term-week';
import { EXAM_KIND_LABEL, useCourseExams } from '@entities/exam';
import { entriesBetween, summarizeByTopic, totalMinutes, useCourseStudyTime } from '@entities/study-time';
import {
  isWeak,
  MASTERY_LABEL,
  masteryOf,
  useCourseTopics,
  useSetAdvancedMaterial,
  type Topic,
  type TopicRowModel,
} from '@entities/topic';
import { diffInDays, formatMinutes, formatShortDate, useToday, weekStartOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';

/** Topics listed under "Çalışma süresi"; the rest show their time in the topic list. */
const STUDY_ROWS = 6;

const toRowModel = (
  topic: Topic,
  today: string,
  currentWeek: number | null,
  studiedMinutes: number,
): TopicRowModel => {
  const mastery = masteryOf(topic);
  if (!topic.inStudyCycle) {
    // Nothing is scheduled for it, so there is no review date or progress to show.
    return {
      id: topic.id,
      title: topic.title,
      weekLabel: topic.weekNumber === null ? null : `${topic.weekNumber}. hafta`,
      mastery,
      masteryLabel: MASTERY_LABEL[mastery],
      reviewLabel: null,
      statsLabel: topic.openTasks > 0 ? `${topic.openTasks} açık görev` : null,
      hasAdvancedMaterial: topic.hasAdvancedMaterial,
      inStudyCycle: false,
    };
  }
  const stats: string[] = [];
  if (topic.solvedProblems > 0) stats.push(`${topic.solvedProblems} problem`);
  if (topic.openTasks > 0) stats.push(`${topic.openTasks} açık görev`);
  if (studiedMinutes > 0) stats.push(`${formatMinutes(studiedMinutes)} çalışıldı`);

  const reviewLabel =
    topic.nextReviewOn === null
      ? null
      : topic.nextReviewOn <= today
        ? 'Tekrar zamanı geldi'
        : `Tekrar: ${formatShortDate(topic.nextReviewOn)} (${diffInDays(today, topic.nextReviewOn)} gün)`;
  const reviewIsDue = topic.nextReviewOn !== null && topic.nextReviewOn <= today;

  return {
    id: topic.id,
    title: topic.title,
    weekLabel:
      topic.weekNumber === null
        ? null
        : currentWeek !== null && topic.weekNumber > currentWeek && topic.openTasks === 0 && topic.nextReviewOn === null
          ? `${topic.weekNumber}. hafta · sırası gelmedi`
          : `${topic.weekNumber}. hafta`,
    mastery,
    masteryLabel: MASTERY_LABEL[mastery],
    reviewLabel,
    reviewIsDue,
    statsLabel: stats.join(' · ') || null,
    hasAdvancedMaterial: topic.hasAdvancedMaterial,
    inStudyCycle: true,
  };
};

/** Composes the course, its topics and its exams into one screen model. */
export function useCourseDetailScreen(courseId: string) {
  const router = useRouter();
  const today = useToday();
  const courseQuery = useCourse(courseId);
  const topicsQuery = useCourseTopics(courseId);
  const examsQuery = useCourseExams(courseId);
  // Not in `queries`: the course is usable without it, so its failure only hides the section.
  const studyQuery = useCourseStudyTime(courseId);
  const advancedMaterial = useSetAdvancedMaterial(courseId);
  const studyCycle = useTopicStudyCycle();
  // Edit mode on the topic list: ticked topics go in or out of the study loop together.
  const [isEditing, setIsEditing] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const deleteCourse = useDeleteCourse();
  const examEditor = useExamEditor(courseId);
  const term = useTermWeek(courseId);
  const currentWeek = term.currentWeek;

  const queries = [courseQuery, topicsQuery, examsQuery];
  const failed = queries.find((q) => q.isError && q.data === undefined);

  const view = useMemo(() => {
    const course = courseQuery.data;
    if (!course) return null;
    const allTopics = topicsQuery.data ?? [];
    const topics = allTopics.filter((t) => t.inStudyCycle);
    const exams = examsQuery.data ?? [];
    const studyEntries = studyQuery.data ?? [];
    const studyRows = summarizeByTopic(studyEntries);
    const minutesByTopic = new Map(studyRows.map((row) => [row.topicId, row.minutes]));
    const longest = Math.max(1, ...studyRows.map((row) => row.minutes));
    const rowModel = (t: Topic) => toRowModel(t, today, currentWeek, minutesByTopic.get(t.id) ?? 0);

    return {
      title: course.name,
      subtitle: course.code,
      stats: [
        { label: 'konu', value: topics.length },
        { label: 'açık görev', value: allTopics.reduce((sum, t) => sum + t.openTasks, 0) },
        { label: 'çözülen problem', value: allTopics.reduce((sum, t) => sum + t.solvedProblems, 0) },
      ],
      weakTopics: topics.filter(isWeak).map(rowModel),
      // Syllabus order, out-of-cycle rows in their week: the list still reads as the syllabus.
      topics: allTopics.map(rowModel),
      outOfCycleCount: allTopics.length - topics.length,
      study: studyQuery.isError
        ? null
        : {
            isLoading: studyQuery.isPending,
            totalLabel: formatMinutes(totalMinutes(studyEntries)),
            weekLabel: formatMinutes(totalMinutes(entriesBetween(studyEntries, weekStartOf(today), today))),
            hasAny: studyEntries.length > 0,
            rows: studyRows.slice(0, STUDY_ROWS).map((row) => ({
              key: row.topicId ?? 'no-topic',
              topicId: row.topicId,
              title: row.title,
              minutesLabel: formatMinutes(row.minutes),
              ratio: row.minutes / longest,
              meta: `${row.sessions} oturum · son ${formatShortDate(row.lastStudiedOn)}`,
            })),
            hiddenCount: Math.max(0, studyRows.length - STUDY_ROWS),
          },
      exams: exams.map((exam) => ({
        id: exam.id,
        title: exam.title,
        kindLabel: EXAM_KIND_LABEL[exam.kind],
        dateLabel: formatShortDate(exam.examDate),
        countdown: exam.examDate < today ? 'geçti' : `${Math.max(0, diffInDays(today, exam.examDate))} gün`,
        isPast: exam.examDate < today,
        // An exam with no topics plans nothing: said where the student will see it.
        topicsLabel: exam.topicCount > 0 ? `${exam.topicCount} konu` : 'konu seçilmedi',
        hasTopics: exam.topicCount > 0,
      })),
    };
  }, [
    courseQuery.data,
    topicsQuery.data,
    examsQuery.data,
    studyQuery.data,
    studyQuery.isError,
    studyQuery.isPending,
    today,
    currentWeek,
  ]);

  return {
    isLoading: queries.some((q) => q.isPending && q.data === undefined),
    error: failed ? describeError(failed.error) : null,
    retry: () => queries.forEach((q) => void q.refetch()),
    view,
    examEditor,
    term,
    onOpenExam: (examId: string) => router.push(`/exam/${examId}`),
    onOpenTopic: (topicId: string) => router.push(`/topic/${topicId}`),
    onToggleAdvanced: (topicId: string, hasAdvancedMaterial: boolean) =>
      advancedMaterial.mutate({ topicId, hasAdvancedMaterial }),
    isTogglingAdvanced: advancedMaterial.isPending,
    topicEditor: {
      isEditing,
      selected,
      isSaving: studyCycle.isSaving,
      /** Ticked topics that are in the loop now, and those that are out. */
      selectedIn: (topicsQuery.data ?? []).filter((t) => selected.has(t.id) && t.inStudyCycle).length,
      selectedOut: (topicsQuery.data ?? []).filter((t) => selected.has(t.id) && !t.inStudyCycle).length,
      onStart: () => setIsEditing(true),
      onStop: () => {
        setIsEditing(false);
        setSelected(new Set());
      },
      onToggle: (topicId: string) =>
        setSelected((current) => {
          const next = new Set(current);
          if (next.has(topicId)) next.delete(topicId);
          else next.add(topicId);
          return next;
        }),
      /** Moves the ticked topics that are not there yet; the others are left as they are. */
      onApply: (inStudyCycle: boolean) => {
        const topicIds = (topicsQuery.data ?? [])
          .filter((t) => selected.has(t.id) && t.inStudyCycle !== inStudyCycle)
          .map((t) => t.id);
        if (topicIds.length === 0) return;
        studyCycle.set(
          { topicIds, inStudyCycle },
          {
            onSuccess: () => {
              setIsEditing(false);
              setSelected(new Set());
            },
          },
        );
      },
    },
    onDelete: () =>
      deleteCourse.mutate(courseId, {
        onSuccess: () => {
          showToast('Ders ve ona bağlı her şey silindi.', 'success');
          router.back();
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      }),
    isDeleting: deleteCourse.isPending,
  };
}
