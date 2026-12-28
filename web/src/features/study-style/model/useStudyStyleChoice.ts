import { STUDY_STYLE, type StudyStyle } from '@domain/study-style';
import { useModuleOpen, useProfile, useSetStudyStyle } from '@entities/profile';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useState } from 'react';
import { changeText } from './changeText';

/**
 * Çalışma düzeni: how the student studies a topic. Picking only marks the
 * choice; `save` writes it, because the change also decides which topics count
 * as finished and when their reviews come.
 */
export function useStudyStyleChoice() {
  const profile = useProfile();
  const setStyle = useSetStudyStyle();
  const reviewsOpen = useModuleOpen('spaced_review');
  const [picked, setPicked] = useState<StudyStyle | null>(null);

  const saved = profile.data?.studyStyle;
  const value = picked ?? saved;
  // Shown as saved at once (useSetStudyStyle), so while it is being written
  // `saved` already says the new one: the confirmation stays until it is done.
  const isChanged = value !== undefined && (value !== saved || (picked !== null && setStyle.isPending));

  return {
    isLoading: profile.isPending,
    /** The setting couldn't be read: nothing is offered until it is. */
    error: profile.data === undefined && profile.isError ? describeError(profile.error) : null,
    retry: () => void profile.refetch(),
    /** A database from before the setting: there is nothing to choose yet. */
    isMissing: profile.isSuccess && saved === undefined,
    value,
    isChanged,
    isSaving: setStyle.isPending,
    onPick: setPicked,
    onCancel: () => setPicked(null),
    /** Writes the choice; untouched, nothing is written. */
    save: async ({ quiet = false }: { quiet?: boolean } = {}) => {
      if (!isChanged || value === undefined || setStyle.isPending) return;
      const change = await setStyle.mutateAsync(value);
      setPicked(null);
      if (!quiet) showToast(changeText(STUDY_STYLE[value].name, change, reviewsOpen), 'success');
    },
  };
}

export type StudyStyleController = ReturnType<typeof useStudyStyleChoice>;
