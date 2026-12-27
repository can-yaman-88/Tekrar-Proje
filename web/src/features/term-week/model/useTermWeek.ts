import { teachingWeekOf, termStartFor } from '@domain/term';
import { useCourseTerms, useSetTermStart } from '@entities/course';
import { formatShortDate, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useMemo, useState } from 'react';

const MAX_WEEK = 20;

/** The day most courses share as their week 1: the semester's. Null when none has one. */
export function sharedTermStart(courses: readonly { termStartDate: string | null }[]): string | null {
  const counts = new Map<string, number>();
  for (const course of courses) {
    if (course.termStartDate) counts.set(course.termStartDate, (counts.get(course.termStartDate) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

/**
 * "Bu hafta dönemin kaçıncı haftası?" — the one fact the planner needs to tell
 * a topic that has been taught from one that has not. Settings has no one
 * course in view, so this is the semester's start: the date most courses
 * share, the one a course without its own borrows (`resolveTermStarts`). A
 * course whose syllabus gave a different date keeps it unless the student
 * says otherwise.
 */
export function useTermWeek() {
  const today = useToday();
  const terms = useCourseTerms();
  const save = useSetTermStart();

  const courses = useMemo(() => terms.data ?? [], [terms.data]);
  const shared = useMemo(() => sharedTermStart(courses), [courses]);
  // Courses whose own start is not the semester's: left alone unless asked.
  const ownStartIds = useMemo(
    () =>
      new Set(
        courses
          .filter((course) => course.termStartDate !== null && course.termStartDate !== shared)
          .map((course) => course.id),
      ),
    [courses, shared],
  );
  const currentWeek = shared === null ? null : teachingWeekOf(shared, today);

  // The stepper starts at the week the calendar already implies.
  const [picked, setPicked] = useState<number | null>(null);
  const draft = picked ?? Math.min(MAX_WEEK, Math.max(1, currentWeek ?? 1));
  const [includeOwnStarts, setIncludeOwnStarts] = useState(false);

  return {
    isLoading: terms.isPending,
    currentWeek,
    /** Where the number comes from, in one line. */
    sourceLabel:
      shared === null
        ? 'Dönem başlangıcı bilinmiyor: plan bütün haftaların konularını işlenmiş sayıyor.'
        : `1. hafta ${formatShortDate(shared)} haftası.` +
          (ownStartIds.size > 0 ? ` ${ownStartIds.size} dersin izlencesinde farklı bir başlangıç var.` : ''),
    draft,
    canDecrease: draft > 1,
    canIncrease: draft < MAX_WEEK,
    onDecrease: () => setPicked(Math.max(1, draft - 1)),
    onIncrease: () => setPicked(Math.min(MAX_WEEK, draft + 1)),
    /** How many courses keep a start of their own; the switch below appears only when there are some. */
    ownStartCount: ownStartIds.size,
    includeOwnStarts,
    onIncludeOwnStarts: setIncludeOwnStarts,
    isDirty: currentWeek === null || draft !== currentWeek,
    isSaving: save.isPending,
    onSave: () => {
      const termStartDate = termStartFor(today, draft);
      const courseIds = courses
        .filter((course) => includeOwnStarts || !ownStartIds.has(course.id))
        .map((course) => course.id);
      if (courseIds.length === 0) {
        showToast('Önce bir ders ekle; dönem haftası derslere yazılır.', 'danger');
        return;
      }
      save.mutate(
        { courseIds, termStartDate },
        {
          onSuccess: () => {
            setPicked(null);
            showToast(
              `Kaydedildi: bu hafta ${draft}. hafta. Plan, sırası gelmemiş haftaların konularını beklemeye alır.`,
              'success',
            );
          },
          onError: (error) => showToast(describeError(error).message, 'danger'),
        },
      );
    },
  };
}

export type TermWeekController = ReturnType<typeof useTermWeek>;
