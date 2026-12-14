import { paths } from '@shared/config';
import {
  BarChart3,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  FileQuestion,
  FolderKanban,
  FolderOpen,
  GraduationCap,
  History,
  Layers,
  ListTodo,
  NotebookPen,
  NotebookText,
  Plug,
  Radar,
  Rocket,
  SatelliteDish,
  Settings,
  Sparkles,
  Timer,
  TrendingUp,
  WandSparkles,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Active only on this exact path, not below it. */
  end?: boolean;
  /** Paths below it that belong to another link (Projeler › Günüm). */
  except?: readonly string[];
}

export interface NavSection {
  /** Shown above the group when the sidebar is open. */
  title: string;
  items: readonly NavItem[];
}

/**
 * The screens a student moves between, top to bottom. Each delivery stage adds
 * its screens here together with their routes (src/app/router.tsx); a link is
 * listed only once its screen exists.
 */
export const MAIN_NAV: readonly NavSection[] = [
  {
    title: 'Çalışma',
    items: [
      { to: paths.home, label: 'Bugün', icon: ListTodo, end: true },
      { to: paths.assistant, label: 'Asistan', icon: Sparkles },
      { to: paths.outsideAssistant, label: 'Dış Asistan', icon: Plug },
      { to: paths.notes, label: 'Notlar', icon: NotebookText },
      { to: paths.cards, label: 'Kartlar', icon: Layers },
      { to: paths.files, label: 'Dosyalar', icon: FolderOpen },
      { to: paths.automation, label: 'Not otomasyonu', icon: WandSparkles },
      { to: paths.week, label: 'Hafta', icon: CalendarDays },
      { to: paths.checkIn, label: 'Günlük değerlendirme', icon: NotebookPen },
    ],
  },
  {
    title: 'MAS',
    items: [
      { to: paths.mas, label: 'MAS kokpiti', icon: Rocket },
      { to: paths.projectsDay, label: 'Günüm', icon: CalendarCheck },
      { to: paths.projects, label: 'Projeler', icon: FolderKanban, except: [paths.projectsDay] },
      { to: paths.radar, label: 'Radar', icon: SatelliteDish },
    ],
  },
  {
    title: 'Plan',
    items: [
      { to: paths.examAnalysis, label: 'Sınav analizi', icon: FileQuestion },
      { to: paths.weeklySummary, label: 'Haftalık özet', icon: BarChart3 },
      { to: paths.studyTime, label: 'Çalışma süreleri', icon: Timer },
      { to: paths.history, label: 'Geçmiş', icon: History },
    ],
  },
  {
    title: 'Defter',
    items: [
      { to: paths.notebook, label: 'Defter', icon: BookOpen },
      { to: paths.courses, label: 'Dersler', icon: GraduationCap },
      { to: paths.reviewRadar, label: 'Tekrar radarı', icon: Radar },
      { to: paths.progress, label: 'Gidişat', icon: TrendingUp },
    ],
  },
];

/** Pinned to the bottom of the sidebar. */
export const FOOTER_NAV: readonly NavItem[] = [{ to: paths.settings, label: 'Ayarlar', icon: Settings }];

