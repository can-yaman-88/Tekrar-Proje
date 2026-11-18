import { MAX_BRIEFING_MISTAKES } from '@domain/session-coach';
import { attachmentRepository, useTaskMaterials, type Attachment } from '@entities/attachment';
import { useSessionBriefing } from '@entities/session-coach';
import { useTopicMistakes, type TopicMistake } from '@entities/topic-mistake';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback, useMemo } from 'react';
import { BRIEFING_MATERIALS, type BriefingTarget } from './task-timer.model';

export type FocusNoteState = 'loading' | 'ready' | 'none';

/**
 * Kokpit: everything shown before the clock starts. The facts — the work,
 * its estimate, what went wrong on the topic before, the files — are read at
 * once from what the app already has; the focus note comes from a model only
 * when the topic has a history, and its absence is never an error.
 */
export function useCockpit(target: BriefingTarget, open: boolean) {
  const mistakesQuery = useTopicMistakes(open ? target.topicId : null);
  const materialsQuery = useTaskMaterials(open ? target.id : null);
  const briefing = useSessionBriefing(target.id, open);

  const focusIds = useMemo(() => new Set(briefing.data?.focusMistakeIds ?? []), [briefing.data?.focusMistakeIds]);
  // The entries the note is about first, then the newest.
  const mistakes: (TopicMistake & { isFocus: boolean })[] = useMemo(() => {
    const open = (mistakesQuery.data ?? []).filter((mistake) => mistake.resolvedAt === null);
    return [...open]
      .sort((a, b) => Number(focusIds.has(b.id)) - Number(focusIds.has(a.id)))
      .slice(0, MAX_BRIEFING_MISTAKES)
      .map((mistake) => ({ ...mistake, isFocus: focusIds.has(mistake.id) }));
  }, [focusIds, mistakesQuery.data]);

  // Nearest first: this task's, its group's, the file it was read from, the topic's.
  const all = materialsQuery.data ?? [];
  const materials = all.filter((item) => !item.isPending).slice(0, BRIEFING_MATERIALS);

  /** One click opens the file in a new tab; a link opens where it points. */
  const openMaterial = useCallback((attachment: Attachment) => {
    if (attachment.kind === 'link') {
      if (attachment.url) window.open(attachment.url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (!attachment.bucket || !attachment.storagePath) {
      showToast('Dosya henüz yüklenmemiş.', 'danger');
      return;
    }
    // Opened now, while the click still counts; pointed at the file once its address arrives.
    const opened = window.open('', '_blank');
    attachmentRepository
      .signedUrl(attachment.bucket, attachment.storagePath)
      .then((url) => {
        if (opened) {
          opened.opener = null;
          opened.location.href = url;
        } else {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
      })
      .catch((error: unknown) => {
        opened?.close();
        showToast(describeError(error).message, 'danger');
      });
  }, []);

  const noteState: FocusNoteState = briefing.isFetching && !briefing.data ? 'loading' : briefing.data?.note ? 'ready' : 'none';

  return {
    target,
    mistakes,
    hiddenMistakes: Math.max(0, (mistakesQuery.data ?? []).filter((mistake) => mistake.resolvedAt === null).length - mistakes.length),
    isLoadingMistakes: mistakesQuery.isPending && open,
    materials,
    hiddenMaterials: Math.max(0, all.length - materials.length),
    isLoadingMaterials: materialsQuery.isPending && open,
    openMaterial,
    note: briefing.data?.note ?? null,
    noteState,
  };
}

export type CockpitController = ReturnType<typeof useCockpit>;
