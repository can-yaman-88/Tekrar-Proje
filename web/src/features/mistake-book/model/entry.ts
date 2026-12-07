import { isVagueMistake, mistakeChip, type TopicMistake } from '@entities/topic-mistake';
import { formatShortDate, localDateOf } from '@shared/lib/date';
import type { MistakeEntryModel } from '../ui/MistakeEntry';

/**
 * How an entry is shown: its sentence, its label when the sentence does not
 * already say it, and "28 Eyl · değerlendirmeden · Kafes sınavı" underneath.
 * Only the check-in's entries say where they came from: the others may be the
 * student's, a quiz's or the assistant's, and the table does not tell which.
 */
export function mistakeEntryModel(mistake: TopicMistake, taskTitle: string | null = null): MistakeEntryModel {
  return {
    id: mistake.id,
    topicId: mistake.topicId,
    body: mistake.body,
    concept: mistake.concept,
    correction: mistake.correction,
    vague: isVagueMistake(mistake),
    chip: mistakeChip(mistake),
    meta: [formatShortDate(localDateOf(mistake.createdAt)), mistake.fromCheckin ? 'değerlendirmeden' : null, taskTitle]
      .filter(Boolean)
      .join(' · '),
    isResolved: mistake.resolvedAt !== null,
    resolvedLabel: mistake.resolvedAt ? `çözüldü: ${formatShortDate(localDateOf(mistake.resolvedAt))}` : null,
    fileCount: mistake.fileCount,
    tags: mistake.tags ?? [],
    occurrences: mistake.occurrences ?? 1,
    reopenedCount: mistake.reopenedCount ?? 0,
  };
}
