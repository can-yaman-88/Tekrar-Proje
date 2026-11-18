import { clozeNumbers } from '@domain/cloze';

/** "{{c3::seçili}}": the selection made a blank, numbered after the others (or the same as the last one). */
export function wrapCloze(text: string, start: number, end: number, sameNumber = false): { text: string; caret: number } {
  const numbers = clozeNumbers(text);
  const highest = numbers.length ? Math.max(...numbers) : 0;
  const index = sameNumber && highest > 0 ? highest : highest + 1;
  const selected = text.slice(start, end) || '…';
  const blank = `{{c${index}::${selected}}}`;
  return { text: `${text.slice(0, start)}${blank}${text.slice(end)}`, caret: start + blank.length };
}
