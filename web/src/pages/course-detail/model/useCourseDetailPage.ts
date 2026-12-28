import { teachingWeekOf } from '@domain/term';
import { courseAccent, useCourse, useCourseTerms, useDeleteCourse, useSetCourseArchived, useSetGeneralStudy } from '@entities/course';
import { EXAM_KIND_LABEL, useCourseExams } from '@entities/exam';
import { useModuleOpen } from '@entities/profile';
import { entriesBetween, summarizeByTopic, totalMinutes, useCourseStudyTime } from '@entities/study-time';
import { isWeak, MASTERY_LABEL, masteryOf, type Topic, type TopicRowModel, useCourseTopics, useSetAdvancedMaterial } from '@entities/topic';
import { useExamEditor } from '@features/exam-edit';
import { useTopicWrites } from '@features/topic-add';
import { useTopicStudyCycle } from '@features/topic-study-cycle';
import { paths } from '@shared/config';
import { confirmAction } from '@shared/lib/confirm';
import { diffInDays, formatMinutes, formatShortDate, useToday, weekStartOf } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';

/** Topics listed under "Çalışma süresi"; the rest show their time in the topic list. */
const STUDY_ROWS = 8;

function toRowModel(topic: Topic, today: string, currentWeek: number | null, studiedMinutes: number, reviewsOpen: boolean): TopicRowModel {
  const mastery = masteryOf(topic);
  const weekLabel = topic.weekNumber === null ? null : `${topic.weekNumber}. hafta`;
  if (!topic.inStudyCycle) {
    // Nothing is scheduled for it, so there is no review date or progress to show.
    return {
      id: topic.id,
      title: topic.title,
      weekLabel: null,
      mastery,
      masteryLabel: MASTERY_LABEL[mastery],
      reviewLabel: null,
      statsLabel: topic.openTasks > 0 ? `${topic.openTasks} açık görev` : null,
      hasAdvancedMaterial: topic.hasAdvancedMaterial,
      inStudyCycle: false,
      notCovered: topic.notCovered ?? false,
    };
  }
  const stats: string[] = [];
  if (topic.solvedProblems > 0) stats.push(`${topic.solvedProblems} problem`);
  if (topic.openTasks > 0) stats.push(`${topic.openTasks} açık görev`);
  if (studiedMinutes > 0) stats.push(`${formatMinutes(studiedMinutes)} çalışıldı`);
  const reviewIsDue = reviewsOpen && topic.nextReviewOn !== null && topic.nextReviewOn <= today;
  return {
    id: topic.id,
    title: topic.title,
    // The list is grouped by week already; a row only says when its week has not come yet.
    weekLabel:
      weekLabel !== null && currentWeek !== null && (topic.weekNumber ?? 0) > currentWeek && topic.openTasks === 0 && topic.nextReviewOn === null
        ? 'sırası gelmedi'
        : null,
    mastery,
    masteryLabel: MASTERY_LABEL[mastery],
    reviewLabel:
      topic.nextReviewOn === null || !reviewsOpen
        ? null
        : reviewIsDue
          ? 'Tekrar zamanı geldi'
          : `Tekrar: ${formatShortDate(topic.nextReviewOn)} (${diffInDays(today, topic.nextReviewOn)} gün)`,
    reviewIsDue,
    statsLabel: stats.join(' · ') || null,
    hasAdvancedMaterial: topic.hasAdvancedMaterial,
    inStudyCycle: true,
    notCovered: topic.notCovered ?? false,
  };
}


/** One course: its topics in syllabus order, its exams, the time that went into it. */
export function useCourseDetailPage(courseId: string) {
  const navigate = useNavigate();
  const today = useToday();
  const courseQuery = useCourse(courseId);
  const topicsQuery = useCourseTopics(courseId);
  const examsQuery = useCourseExams(courseId);
  const studyQuery = useCourseStudyTime(courseId);
  const terms = useCourseTerms();
  const reviewsOpen = useModuleOpen('spaced_review');
  const advanced = useSetAdvancedMaterial();
  const studyCycle = useTopicStudyCycle();
  const topicWrites = useTopicWrites(courseId);
  const examEditor = useExamEditor(courseId);
  const deleteCourse = useDeleteCourse();
  const setArchived = useSetCourseArchived();
  const setGeneralStudy = useSetGeneralStudy();
  const [isEditing, setIsEditing] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [showExamForm, setShowExamForm] = useState(false);
  const [dialog, setDialog] = useState<'course' | 'topics' | 'topic' | 'task' | null>(null);

  const termStart = terms.data?.find((row) => row.id === courseId)?.termStartDate ?? null;
  const currentWeek = termStart ? teachingWeekOf(termStart, today) : null;
  const queries = [courseQuery, topicsQuery, examsQuery];
  const failed = queries.find((query) => query.isError && query.data === undefined);

  const selectedTopics = (topicsQuery.data ?? []).filter((topic) => selected.has(topic.id));
  const onlyTopic = selectedTopics.length === 1 ? selectedTopics[0] : undefined;
  const stopEditing = () => {
    setIsEditing(false);
    setSelected(new Set());
  };

  const view = useMemo(() => {
    const course = courseQuery.data;
    if (!course) return null;
    const allTopics = topicsQuery.data ?? [];
    const inCycle = allTopics.filter((topic) => topic.inStudyCycle);
    const entries = studyQuery.data ?? [];
    const studyRows = summarizeByTopic(entries);
    const minutesByTopic = new Map(studyRows.map((row) => [row.topicId, row.minutes]));
    const longest = Math.max(1, ...studyRows.map((row) => row.minutes));
    const rowModel = (topic: Topic) => toRowModel(topic, today, currentWeek, minutesByTopic.get(topic.id) ?? 0, reviewsOpen);
    const weeks = new Map<number | null, TopicRowModel[]>();
    for (const topic of allTopics) weeks.set(topic.weekNumber, [...(weeks.get(topic.weekNumber) ?? []), rowModel(topic)]);
    const solid = inCycle.filter((topic) => masteryOf(topic) === 'solid').length;

    return {
      title: course.name,
      code: course.code,
      isArchived: Boolean(course.archivedAt),
      accent: courseAccent(course),
      weekLabel: currentWeek === null ? 'Dönem haftası girilmedi' : `Dönemin ${currentWeek}. haftası`,
      stats: [
        { label: 'Konu', value: String(inCycle.length), hint: allTopics.length > inCycle.length ? `${allTopics.length - inCycle.length} döngü dışı` : null },
        { label: 'Sağlam', value: inCycle.length ? `%${Math.round((solid / inCycle.length) * 100)}` : '—', hint: `${solid} konu` },
        { label: 'Açık görev', value: String(allTopics.reduce((sum, topic) => sum + topic.openTasks, 0)), hint: null },
        { label: 'Bu hafta', value: formatMinutes(totalMinutes(entriesBetween(entries, weekStartOf(today), today))), hint: `toplam ${formatMinutes(totalMinutes(entries))}` },
      ],
      // Out of their week's group, weak topics say which week they are from.
      weakTopics: inCycle.filter(isWeak).map((topic) => ({ ...rowModel(topic), weekLabel: topic.weekNumber === null ? null : `${topic.weekNumber}. hafta` })),
      weeks: [...weeks.entries()].sort(([a], [b]) => (a ?? 99) - (b ?? 99)),
      outOfCycleCount: allTopics.length - inCycle.length,
      study: studyQuery.isError
        ? null
        : {
            isLoading: studyQuery.isPending,
            hasAny: entries.length > 0,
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
      exams: (examsQuery.data ?? []).map((exam) => ({
        id: exam.id,
        title: exam.title,
        date: exam.examDate,
        kindLabel: EXAM_KIND_LABEL[exam.kind],
        dateLabel: formatShortDate(exam.examDate),
        countdown: exam.examDate < today ? 'geçti' : exam.examDate === today ? 'bugün' : `${diffInDays(today, exam.examDate)} gün`,
        isPast: exam.examDate < today,
        soon: exam.examDate >= today && diffInDays(today, exam.examDate) <= 7,
        topicsLabel: exam.topicCount > 0 ? `${exam.topicCount} konu` : 'konu seçilmedi',
        hasTopics: exam.topicCount > 0,
      })),
    };
  }, [courseQuery.data, topicsQuery.data, examsQuery.data, studyQuery.data, studyQuery.isError, studyQuery.isPending, today, currentWeek, reviewsOpen]);

  return {
    isLoading: queries.some((query) => query.isPending && query.data === undefined),
    error: failed ? describeError(failed.error) : null,
    retry: () => queries.forEach((query) => void query.refetch()),
    view,
    course: courseQuery.data,
    dialog,
    onOpenDialog: setDialog,
    onCloseDialog: () => setDialog(null),
    generalStudy: {
      on: courseQuery.data?.generalStudy ?? false,
      onToggle: () => {
        const on = !(courseQuery.data?.generalStudy ?? false);
        setGeneralStudy.mutate(
          { courseId, on },
          {
            onSuccess: () => showToast(on ? 'Plan bu derse haftada bir genel çalışma koyacak.' : 'Bu derse konusuz çalışma konmayacak.', 'success'),
            onError: (error) => showToast(describeError(error).message, 'danger'),
          },
        );
      },
    },
    examEditor,
    showExamForm,
    toggleExamForm: () => setShowExamForm((value) => !value),
    onToggleAdvanced: (topicId: string, hasAdvancedMaterial: boolean) =>
      advanced.mutate({ topicId, hasAdvancedMaterial }, { onError: (error) => showToast(describeError(error).message, 'danger') }),
    isTogglingAdvanced: advanced.isPending,
    topicEditor: {
      isEditing,
      selected,
      isSaving: studyCycle.isSaving,
      selectedIn: selectedTopics.filter((topic) => topic.inStudyCycle).length,
      selectedOut: selectedTopics.filter((topic) => !topic.inStudyCycle).length,
      /** Set when exactly one topic is ticked: its name and week can be changed. */
      only: onlyTopic ? { id: onlyTopic.id, title: onlyTopic.title, weekNumber: onlyTopic.weekNumber } : null,
      onStart: () => setIsEditing(true),
      onStop: stopEditing,
      onToggle: (topicId: string) =>
        setSelected((current) => {
          const next = new Set(current);
          if (next.has(topicId)) next.delete(topicId);
          else next.add(topicId);
          return next;
        }),
      /** Moves the ticked topics that are not there yet; the others are left as they are. */
      onApply: (inStudyCycle: boolean) => {
        const topicIds = selectedTopics.filter((topic) => topic.inStudyCycle !== inStudyCycle).map((topic) => topic.id);
        if (topicIds.length === 0) return;
        studyCycle.set({ topicIds, inStudyCycle }, { onSuccess: stopEditing });
      },
      isRemoving: topicWrites.remove.isPending,
      onRemove: async () => {
        if (selectedTopics.length === 0) return;
        const name = onlyTopic ? `"${onlyTopic.title}"` : `${selectedTopics.length} konu`;
        const openTasks = selectedTopics.reduce((sum, topic) => sum + topic.openTasks, 0);
        const ok = await confirmAction({
          title: `${name} silinsin mi?`,
          message: `Görevleri ve tekrar geçmişi de silinir${openTasks > 0 ? ` (${openTasks} açık görev)` : ''}. Geçmiş sayfasından geri alabilirsin. Yalnız plana girmesin istiyorsan döngüden çıkar.`,
          confirmLabel: 'Sil',
          tone: 'danger',
        });
        if (!ok) return;
        topicWrites.remove.mutate(
          { topicIds: selectedTopics.map((topic) => topic.id), label: onlyTopic ? `"${onlyTopic.title}" konusu silindi` : `${selectedTopics.length} konu silindi` },
          { onSuccess: stopEditing },
        );
      },
    },
    onRemoveExam: async (examId: string, title: string) => {
      const ok = await confirmAction({
        title: `${title} silinsin mi?`,
        message: 'Sınav ve kapsadığı konuların bağı silinir. Sınav planı görevleri yerinde kalır.',
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (ok) examEditor.onRemove(examId);
    },
    onDelete: async () => {
      const course = courseQuery.data;
      if (!course) return;
      const ok = await confirmAction({
        title: `${course.name} silinsin mi?`,
        message: 'Konuları, sınavları, görevleri ve program satırları da silinir. Bu geri alınamaz.',
        confirmLabel: 'Dersi sil',
        tone: 'danger',
      });
      if (!ok) return;
      deleteCourse.mutate(courseId, {
        onSuccess: () => {
          showToast('Ders ve ona bağlı her şey silindi.', 'success');
          navigate(paths.courses);
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      });
    },
    onToggleArchive: () => {
      const course = courseQuery.data;
      if (!course) return;
      const next = !course.archivedAt;
      setArchived.mutate(
        { courseId, archived: next, courseName: course.name },
        {
          onSuccess: () =>
            showToast(next ? `${course.name} arşivlendi; plan ve sınav listelerinden çıktı.` : `${course.name} arşivden çıkarıldı.`, 'success'),
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      );
    },
    isArchiving: setArchived.isPending,
    isDeleting: deleteCourse.isPending,
  };
}
