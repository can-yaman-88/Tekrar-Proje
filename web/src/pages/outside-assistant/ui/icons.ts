import type { OutsideToolKind } from '@entities/outside-ai';
import { BookOpenText, CalendarRange, FilePlus2, MessageCircleQuestion, Pencil, Play, Rocket, type LucideIcon } from 'lucide-react';

export const KIND_ICON: Record<OutsideToolKind, LucideIcon> = {
  read: BookOpenText,
  plan: CalendarRange,
  create: FilePlus2,
  change: Pencil,
  question: MessageCircleQuestion,
  session: Play,
  mas: Rocket,
};

/** The screens a call changed, in words ("Görevler, Sınavlar"). */
export const FAMILY_LABEL: Record<string, string> = {
  tasks: 'Görevler',
  courses: 'Dersler',
  topics: 'Konular',
  exams: 'Sınavlar',
  mistakes: 'Hata defteri',
  capacity: 'Kapasite',
  'weekly-plan': 'Haftalık plan',
  attachments: 'Dosyalar',
  checkins: 'Günlük değerlendirme',
  memories: 'Asistan hafızası',
  directives: 'Plan kuralları',
  cards: 'Kartlar',
  'past-exams': 'Geçmiş sınavlar',
  mas: 'MAS',
};
