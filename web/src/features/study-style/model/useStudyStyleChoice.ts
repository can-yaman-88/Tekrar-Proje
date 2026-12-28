import { STUDY_STYLE, type StudyStyle } from '@domain/study-style';
import { useModuleOpen, useProfile, useSetStudyStyle } from '@entities/profile';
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
  const isChanged = value !== undefined && value !== saved;

  return {
    isLoading: profile.isPending,
    /** A database from before the setting: there is nothing to choose yet. */
    isMissing: profile.isSuccess && saved === undefined,
    value,
    isChanged,
    isSaving: setStyle.isPending,
    onPick: setPicked,
    onCancel: () => setPicked(null),
    /** Writes the choice; untouched, nothing is written. */
    save: async ({ quiet = false }: { quiet?: boolean } = {}) => {
      if (!isChanged || value === undefined) return;
      const change = await setStyle.mutateAsync(value);
      setPicked(null);
      if (!quiet) showToast(changeText(STUDY_STYLE[value].name, change, reviewsOpen), 'success');
    },
  };
}

export type StudyStyleController = ReturnType<typeof useStudyStyleChoice>;
