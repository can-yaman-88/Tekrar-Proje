import type { SetupStepId } from '@domain/setup-guide';
import { useSetupGuide } from '@entities/setup-guide';
import { assistantAskPath, paths, settingsPath } from '@shared/config';

/** Where each step is done, and the button that takes the student there. */
export const STEP_ACTIONS: Record<SetupStepId, { to: string; label: string }> = {
  ai_key: { to: settingsPath('aiKey'), label: 'Anahtar ekle' },
  syllabus: { to: settingsPath('syllabus'), label: 'İzlence yükle' },
  exams: { to: paths.courses, label: 'Derslere git' },
  term_week: { to: settingsPath('termWeek'), label: 'Dönem haftasını gir' },
  class_schedule: { to: settingsPath('classSchedule'), label: 'Ders programına git' },
  capacity: { to: settingsPath('capacity'), label: 'Kapasiteyi ayarla' },
  // The request Bugün's "Asistanla planla" writes: the student reads it, sends it, applies the preview.
  first_plan: { to: assistantAskPath('Bu haftamı planla ve önizlemesini göster.', undefined, { needs: 'write' }), label: 'Asistanı aç' },
  first_session: { to: paths.home, label: 'Bugün’e git' },
  first_check_in: { to: paths.checkIn, label: 'Değerlendirme yaz' },
};

/** The study loop the app runs, in five words, for the page's top. */
export const LOOP = [
  { title: 'İzlence', text: 'Dersler, konular ve sınavlar' },
  { title: 'Plan', text: 'Konular günlere dağılır' },
  { title: 'Çalış', text: 'Bugün’deki görevler, sayaçla' },
  { title: 'Değerlendir', text: 'Günün sonunda bir paragraf' },
  { title: 'Düzelt', text: 'Plan kendini yeniden kurar' },
] as const;

export function useSetupPage() {
  return useSetupGuide();
}
