import { ORIGINAL_STYLE, type StudyStyle } from '@domain/study-style';
import { useProfile } from './profile.queries';

/** How the student studies a topic; the original loop while the profile loads or before the setting existed. */
export function useStudyStyle(): StudyStyle {
  const profile = useProfile();
  return profile.data?.studyStyle ?? ORIGINAL_STYLE;
}
