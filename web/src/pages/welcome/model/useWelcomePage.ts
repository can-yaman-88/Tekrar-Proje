import { useCourses } from '@entities/course';
import { useSetupGuide } from '@entities/setup-guide';
import { useWeekTime } from '@features/capacity';
import { useStudyStyleChoice } from '@features/study-style';
import { paths, weekPlanPath, WELCOME_STEP_PARAM } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

/** The four questions, in order. */
export const WELCOME_STEPS = ['Dersler', 'Konular', 'Sınavlar', 'Vakit'] as const;

/**
 * İlk kurulum: four short questions, then the first week's plan. Every answer
 * is written as it is given, so leaving halfway loses nothing; the question
 * on screen is in the address, so the browser's back button works.
 */
export function useWelcomePage() {
  const today = useToday();
  const guide = useSetupGuide();
  const courses = useCourses(today);
  const time = useWeekTime();
  const style = useStudyStyleChoice();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [isLeaving, setIsLeaving] = useState(false);

  const active = (courses.data ?? []).filter((course) => !course.archivedAt);
  const asked = Number(params.get(WELCOME_STEP_PARAM) ?? '1') - 1;
  const inRange = Number.isInteger(asked) && asked >= 0 && asked < WELCOME_STEPS.length ? asked : 0;
  // The later questions are about the courses: without one, the first comes first.
  const step = courses.isSuccess && active.length === 0 ? 0 : inRange;
  const goTo = (next: number) => setParams({ [WELCOME_STEP_PARAM]: String(next + 1) });

  /** The buttons wait from the press until the next screen: a second press in between would write or leave twice. */
  const leave = async (to: string, saveFirst?: () => Promise<void>) => {
    if (isLeaving) return;
    setIsLeaving(true);
    try {
      await saveFirst?.();
    } catch (cause) {
      showToast(describeError(cause).message, 'danger');
      setIsLeaving(false);
      return;
    }
    try {
      await guide.markWelcomed();
      await navigate(to, { replace: true });
    } catch {
      // The toast already says why; the student stays and can try again.
      setIsLeaving(false);
    }
  };
  const isLast = step === WELCOME_STEPS.length - 1;
  // The last question is about the student's own settings: asked only once they are read.
  const unread = isLast ? style.error : null;

  return {
    today,
    isLoading: guide.isLoading || courses.isPending,
    error: courses.isError ? describeError(courses.error) : unread,
    retry: () => (courses.isError ? void courses.refetch() : style.retry()),
    /** Opened again from Ayarlar, on an account already under way. */
    isReturning: guide.state !== null && !guide.welcome,
    courses: active,
    step,
    isLast,
    isLeaving,
    time,
    style,
    isSaving: time.isSaving || style.isSaving,
    canGoOn: active.length > 0 && !time.isSaving && !style.isSaving,
    onBack: () => goTo(Math.max(0, step - 1)),
    onNext: async () => {
      if (!isLast) {
        goTo(step + 1);
        return;
      }
      await leave(weekPlanPath(), async () => {
        await time.save();
        // The first plan is made in the style picked here. On an account already
        // under way, what the change did to its topics is said too.
        await style.save({ quiet: guide.welcome });
      });
    },
    onSkip: () => void leave(paths.home),
  };
}
