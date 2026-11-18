/** What the student is typing a reference for, and where it started. */
export interface ActiveTrigger {
  trigger: '@' | '#' | '/';
  /** What follows the trigger up to the caret. */
  query: string;
  /** Index of the trigger character in the text. */
  start: number;
}

const MAX_QUERY = 40;

/**
 * The reference being typed at the caret, if any.
 *   @ and # start a reference at the beginning of the text or after a space;
 *     the query may hold spaces ("@carnot cev") but no line break.
 *   / is a template only as the very first character of the message.
 */
export function activeTrigger(text: string, caret: number): ActiveTrigger | null {
  const before = text.slice(0, caret);
  if (before.startsWith('/') && !/\s/.test(before)) return { trigger: '/', query: before.slice(1), start: 0 };
  for (let index = before.length - 1; index >= 0 && before.length - index <= MAX_QUERY + 1; index--) {
    const char = before.charAt(index);
    if (char === '\n') return null;
    if ((char === '@' || char === '#') && (index === 0 || /\s/.test(before.charAt(index - 1)))) {
      const query = before.slice(index + 1);
      // Two spaces in a row end a reference: the student moved on.
      if (query.includes('  ')) return null;
      return { trigger: char, query, start: index };
    }
  }
  return null;
}

/** The text with the typed reference replaced by its label, and where the caret goes after it. */
export function replaceTrigger(text: string, active: ActiveTrigger, caret: number, replacement: string): { text: string; caret: number } {
  const next = `${text.slice(0, active.start)}${replacement}${text.slice(caret)}`;
  return { text: next, caret: active.start + replacement.length };
}
