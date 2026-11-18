import { filePageOf, rowLinkText } from '@domain/note-links';

/** A page a [[file:<id>#s=12]] link points at, or null. */
export const pageOfHeading = filePageOf;

/**
 * Text selected in a PDF as a quote of the note: the words as a quote block
 * and a link back to the file's page — `[[file:<id>#s=12|Ders 5 s. 12]]` —
 * which opens the PDF beside the note at that page.
 */
export function quoteFromPdf(text: string, file: { id: string; title: string }, page: number): string {
  const clean = text
    .replace(/-\n(?=\p{Ll})/gu, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const link = rowLinkText('file', file.id, `${file.title} s. ${page}`).replace(/^\[\[file:([0-9a-f-]+)\|/, `[[file:$1#s=${page}|`);
  return `> ${clean}\n> — ${link}`;
}
