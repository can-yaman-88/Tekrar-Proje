import { openQuestions, usePendingApprovals, useStudentQuestions } from '@entities/outside-ai';
import { useHiddenModules } from '@entities/profile';
import { selectUserId, useSessionStore } from '@entities/session';
import { sectionOf, visibleSections, type SectionId } from '@shared/config';
import { BookOpen, CalendarDays, ListTodo, RotateCcw, Sparkles, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useLocation } from 'react-router';

const ICONS: Record<SectionId, LucideIcon> = {
  today: ListTodo,
  plan: CalendarDays,
  courses: BookOpen,
  review: RotateCcw,
  assistant: Sparkles,
};

export interface NavSection {
  id: SectionId;
  label: string;
  /** The section's first screen that is on. */
  to: string;
  icon: LucideIcon;
  isCurrent: boolean;
  /** Work waiting inside, and what the number counts. */
  waiting: { count: number; label: string; urgent: boolean } | null;
}

/** The five sections with where the student is and what waits in each. */
export function useSections(): NavSection[] {
  const { pathname } = useLocation();
  const hidden = useHiddenModules();
  const signedIn = useSessionStore(selectUserId) !== null;
  const questions = useStudentQuestions(signedIn).data;
  const approvals = usePendingApprovals(signedIn).data;

  return useMemo(() => {
    const open = openQuestions(questions ?? []);
    const left = (approvals ?? []).filter((item) => !item.expired).length;
    const waiting: Partial<Record<SectionId, NavSection['waiting']>> = {
      today: { count: open.length, label: 'açık soru', urgent: open.some((row) => row.urgent) },
      assistant: { count: left, label: 'onay bekleyen', urgent: false },
    };
    const current = sectionOf(pathname)?.id;
    return visibleSections(hidden).map((section) => {
      const mark = waiting[section.id] ?? null;
      return {
        id: section.id,
        label: section.label,
        to: section.tabs[0]?.to ?? '/',
        icon: ICONS[section.id],
        isCurrent: section.id === current,
        waiting: mark && mark.count > 0 ? mark : null,
      };
    });
  }, [approvals, hidden, pathname, questions]);
}
