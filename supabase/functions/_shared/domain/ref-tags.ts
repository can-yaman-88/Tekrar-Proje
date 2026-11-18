// Short tags for what a question points at.
//
// Picking a task with @ used to write the task's whole name into the
// sentence, next to the chip that already names it. Now the sentence gets a
// tag — "T1", "K2", "H1" — and the chip shows the tag beside the name:
// "T1'i cumaya al" reads like the student means it.
//
// A tag belongs to one question: the app numbers each kind from 1 while the
// question is written. The thread's handles (assistant-chat/handles.ts) are
// another numbering — "T1" of this question may be the thread's "T4" — so the
// assistant swaps every tag for the thread's handle before the model reads the
// question, and the model sees the same "T4" it finds under POINTED AT.
import type { ContextRef, ContextRefKind } from '../contracts/assistant.contract.ts';

/** The tag's letter for each kind — the same letters as the thread's handles. */
export const REF_TAG_PREFIX: Record<ContextRefKind, string> = {
  course: 'D',
  topic: 'K',
  exam: 'S',
  task: 'T',
  mistake: 'H',
  attachment: 'E',
  file: 'F',
  question: 'Q',
  card: 'C',
  note: 'N',
  quiz: 'Z',
};

/** "T1" … "T99". */
export const REF_TAG_PATTERN = /^[DKSTHEFQCNZ][1-9][0-9]?$/;

/**
 * The next tag of a kind: one above the highest given out so far, so a chip
 * taken away never lends its tag to the next pick.
 */
export function nextRefTag(kind: ContextRefKind, taken: readonly (string | null | undefined)[]): string {
  const prefix = REF_TAG_PREFIX[kind];
  let highest = 0;
  for (const tag of taken) {
    if (!tag || tag[0] !== prefix || !REF_TAG_PATTERN.test(tag)) continue;
    highest = Math.max(highest, Number(tag.slice(1)));
  }
  return `${prefix}${Math.min(99, highest + 1)}`;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A tag as a word of its own: "T1", "T1'i", "(T1)" — never inside "T12" or "AT1". */
const tagWord = (tags: readonly string[]): string =>
  `(?<![\\p{L}\\p{N}_])(?:${tags.map(escape).join('|')})(?!\\p{N})`;

/**
 * Every tag of the question's refs swapped for the row's handle. All at once,
 * so "T1 ↔ T2" cannot undo itself halfway. A ref without a tag, or a tag the
 * handle function does not know, leaves the text as it is.
 */
export function replaceRefTags(
  text: string,
  refs: readonly Pick<ContextRef, 'kind' | 'id' | 'tag'>[],
  handleOf: (ref: Pick<ContextRef, 'kind' | 'id'>) => string | null,
): string {
  const handles = new Map<string, string>();
  for (const ref of refs) {
    if (!ref.tag || !REF_TAG_PATTERN.test(ref.tag) || handles.has(ref.tag)) continue;
    const handle = handleOf(ref);
    if (handle) handles.set(ref.tag, handle);
  }
  if (handles.size === 0) return text;
  return text.replace(new RegExp(tagWord([...handles.keys()]), 'gu'), (tag) => handles.get(tag) ?? tag);
}

/**
 * A tag taken out of a draft when its chip is removed — with the suffix
 * Turkish hangs on it ("T1'i") and one space — so the sentence does not keep
 * pointing at nothing.
 */
export function removeRefTag(text: string, tag: string): string {
  if (!REF_TAG_PATTERN.test(tag)) return text;
  return text.replace(new RegExp(`${tagWord([tag])}(?:['’]\\p{L}*)?[ \\t]?`, 'gu'), '');
}
