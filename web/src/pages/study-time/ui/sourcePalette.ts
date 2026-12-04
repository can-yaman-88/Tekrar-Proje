import type { StudySource } from '@entities/study-time';

/**
 * Token CSS colours for each study clock, chosen from Tekrar's existing CSS
 * custom properties so light, dark and the neon skin all stay distinct.
 */
export const SOURCE_COLOR: Record<StudySource, string> = {
  task: 'var(--primary)',
  timer: 'var(--neon-cyan)',
  entry: 'var(--warning)',
};
