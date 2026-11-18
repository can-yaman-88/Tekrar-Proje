import type { AssistantRefKind } from '@contracts/assistant.contract';
import {
  BookOpen,
  CalendarClock,
  FileText,
  Globe,
  GraduationCap,
  Layers,
  ListChecks,
  type LucideIcon,
  NotebookPen,
  Paperclip,
  ScrollText,
  TriangleAlert,
  FileQuestion,
  ClipboardPen,
  StickyNote,
  Rocket,
} from 'lucide-react';

/** How each kind of row looks wherever it is named: a chip, a badge, a menu row. */
export const REF_VISUAL: Record<AssistantRefKind, { icon: LucideIcon; tone: string; label: string }> = {
  course: { icon: GraduationCap, tone: 'bg-primary-muted text-primary', label: 'Ders' },
  topic: { icon: BookOpen, tone: 'bg-success-muted text-success', label: 'Konu' },
  exam: { icon: CalendarClock, tone: 'bg-warning-muted text-warning', label: 'Sınav' },
  task: { icon: ListChecks, tone: 'bg-primary-muted text-primary', label: 'Görev' },
  mistake: { icon: TriangleAlert, tone: 'bg-danger-muted text-danger', label: 'Hata' },
  attachment: { icon: Paperclip, tone: 'bg-surface-muted text-fg-muted', label: 'Ek' },
  file: { icon: FileText, tone: 'bg-surface-muted text-fg-muted', label: 'Dosya' },
  directive: { icon: ScrollText, tone: 'bg-surface-muted text-fg-muted', label: 'Kural' },
  memory: { icon: NotebookPen, tone: 'bg-surface-muted text-fg-muted', label: 'Hafıza' },
  web: { icon: Globe, tone: 'bg-primary-muted text-primary', label: 'Web' },
  question: { icon: FileQuestion, tone: 'bg-warning-muted text-warning', label: 'Çıkmış soru' },
  card: { icon: Layers, tone: 'bg-success-muted text-success', label: 'Kart' },
  note: { icon: StickyNote, tone: 'bg-warning-muted text-warning', label: 'Not' },
  quiz: { icon: ClipboardPen, tone: 'bg-primary-muted text-primary', label: 'Sınav notları' },
  mas_task: { icon: Rocket, tone: 'bg-success-muted text-success', label: 'MAS görevi' },
};
