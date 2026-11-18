import { useCourses } from '@entities/course';
import { useRecentUploads, useRemoveUpload } from '@entities/syllabus-upload';
import { useErrorDigestScreen } from '@features/error-digest';
import { useFocusTimerLink } from '@features/focus-timer';
import { useLearnedCapacity } from '@features/capacity';
import { useLlmApiKey } from '@features/llm-key';
import { useLlmModelSettings } from '@features/llm-model';
import { useScheduleEditor } from '@features/class-schedule';
import { useSyllabusUpload } from '@features/syllabus-upload';
import { useTermWeek } from '@features/term-week';
import type { SyllabusUpload } from '@entities/syllabus-upload';
import { todayLocal } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';

/**
 * The settings screen's wiring: every card's controller in one place, so the
 * page itself only lays them out. Courses feed both the schedule editor
 * (which course a slot belongs to) and the course list (term week is per
 * course in the mobile app, the semester's here).
 */
export function useSettingsPage() {
  const today = todayLocal();
  const courses = useCourses(today);

  const defaultCourseId = courses.data?.[0]?.id ?? null;
  const editor = useScheduleEditor(defaultCourseId);
  const syllabus = useSyllabusUpload();
  const uploads = useRecentUploads();
  const removeUpload = useRemoveUpload();
  const capacity = useLearnedCapacity();
  const term = useTermWeek();
  const llmModel = useLlmModelSettings();
  const apiKey = useLlmApiKey();
  const focusTimer = useFocusTimerLink();
  const errorDigest = useErrorDigestScreen();

  return {
    courses,
    editor,
    syllabus,
    uploads,
    onRemoveUpload: (upload: SyllabusUpload) =>
      removeUpload.mutate(upload, {
        onError: (error) => showToast(describeError(error).message, 'danger'),
      }),
    removingUploadId: removeUpload.isPending ? (removeUpload.variables?.id ?? null) : null,
    capacity,
    term,
    llmModel,
    apiKey,
    focusTimer,
    errorDigest,
  };
}

export type SettingsPageModel = ReturnType<typeof useSettingsPage>;
