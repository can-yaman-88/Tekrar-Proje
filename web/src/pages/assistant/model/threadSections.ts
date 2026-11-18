import type { AssistantThread } from '@entities/assistant';
import { addDays, localDateOf } from '@shared/lib/date';

function dateLabel(thread: AssistantThread, today: string): string {
  const day = localDateOf(thread.lastMessageAt);
  if (day === today) return 'Bugün';
  if (day === addDays(today, -1)) return 'Dün';
  if (day >= addDays(today, -7)) return 'Son 7 gün';
  if (day >= addDays(today, -30)) return 'Son 30 gün';
  return 'Daha eski';
}

export interface Section {
  /** "folder:Termo vize", "date:Bugün": what the fold state is kept under. */
  key: string;
  label: string;
  /** The group's own name; null for the date sections and the archive. */
  folder: string | null;
  threads: AssistantThread[];
}

/** Groups the student made come first, by name; the rest by when they last moved; archived ones last. */
export function threadSections(threads: readonly AssistantThread[], today: string): Section[] {
  const folders = new Map<string, AssistantThread[]>();
  const dates = new Map<string, AssistantThread[]>();
  const archived: AssistantThread[] = [];
  for (const thread of threads) {
    if (thread.archivedAt) archived.push(thread);
    else if (thread.folder) folders.set(thread.folder, [...(folders.get(thread.folder) ?? []), thread]);
    else {
      const label = dateLabel(thread, today);
      dates.set(label, [...(dates.get(label) ?? []), thread]);
    }
  }
  return [
    ...[...folders.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'tr'))
      .map(([name, rows]) => ({ key: `folder:${name}`, label: name, folder: name, threads: rows })),
    ...[...dates.entries()].map(([label, rows]) => ({ key: `date:${label}`, label, folder: null, threads: rows })),
    ...(archived.length ? [{ key: 'archive', label: 'Arşiv', folder: null, threads: archived }] : []),
  ];
}

