import type { SetupStepId } from '@domain/setup-guide';
import { useSetupGuide } from '@entities/setup-guide';
import { paths, settingsPath, weekPlanPath } from '@shared/config';

/** Where each step is done, and the button that takes the student there. */
export const STEP_ACTIONS: Record<SetupStepId, { to: string; label: string }> = {
  ai_key: { to: settingsPath('aiKey'), label: 'Anahtar ekle' },
  syllabus: { to: settingsPath('syllabus'), label: 'İzlence yükle' },
  exams: { to: paths.courses, label: 'Derslere git' },
  term_week: { to: settingsPath('termWeek'), label: 'Dönem haftasını gir' },
  class_schedule: { to: settingsPath('classSchedule'), label: 'Ders programına git' },
  capacity: { to: settingsPath('capacity'), label: 'Kapasiteyi ayarla' },
  first_plan: { to: weekPlanPath(), label: 'Haftayı planla' },
  first_session: { to: paths.home, label: 'Bugün’e git' },
  first_check_in: { to: paths.checkIn, label: 'Değerlendirme yaz' },
};

/** The study loop the app runs, in five words, for the page's top. */
export { SETUP_LOOP as LOOP } from '@domain/setup-guide';

export function useSetupPage() {
  return useSetupGuide();
}
