import type { LibraryPlaces } from '@entities/attachment';
import { foldNoteText } from '@entities/note';

const words = (text: string): string[] =>
  foldNoteText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3);

/**
 * The topic a to-do line is most likely about: the one whose title shares
 * the most words with it (a course named in it counts a little), else the
 * note's own topic, else none — the student picks it then.
 */
export function guessTopic(line: string, places: Pick<LibraryPlaces, 'courses' | 'topics'> | undefined, fallback: string | null): string | null {
  if (!places) return fallback;
  const said = new Set(words(line));
  const stem = (word: string) => word.slice(0, 5);
  const saidStems = new Set([...said].map(stem));
  const courseScore = new Map(
    places.courses.map((course) => [course.id, words(`${course.name} ${course.code ?? ''}`).filter((word) => said.has(word) || saidStems.has(stem(word))).length * 0.5]),
  );
  let best: { id: string; score: number } | null = null;
  for (const topic of places.topics) {
    const shared = words(topic.title).filter((word) => said.has(word) || saidStems.has(stem(word))).length;
    const score = shared + (courseScore.get(topic.courseId) ?? 0);
    if (shared === 0 && score === 0) continue;
    if (!best || score > best.score) best = { id: topic.id, score };
  }
  if (best && best.score >= 1) return best.id;
  return fallback ?? null;
}
