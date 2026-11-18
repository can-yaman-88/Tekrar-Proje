import type { NoteReviewItem } from '@contracts/note-coach.contract';

export interface AppliedReview {
  body: string;
  applied: string[];
  /** Remarks whose block is no longer in the note as it was read (changed meanwhile): left alone. */
  skipped: string[];
}

/**
 * The note with the accepted remarks of a Feynman check written in: a block
 * rewritten (wrong, unclear), or the missing text added after it. Each block
 * is found by its text as it was read; one the student changed since is not
 * touched. Remarks on the same block apply one after another.
 */
export function applyReview(body: string, items: readonly NoteReviewItem[]): AppliedReview {
  let text = body;
  const applied: string[] = [];
  const skipped: string[] = [];
  // Later blocks first, so an insertion never moves a block still to come.
  const ordered = [...items].filter((item) => item.suggestion !== null).sort((a, b) => b.block.index - a.block.index);
  const current = new Map<number, string>();
  for (const item of ordered) {
    const block = current.get(item.block.index) ?? item.block.text;
    const at = text.indexOf(block);
    if (at < 0 || item.suggestion === null) {
      skipped.push(item.id);
      continue;
    }
    const suggestion = item.suggestion.trim();
    const next = item.verdict === 'missing' ? `${block}\n\n${suggestion}` : suggestion;
    text = `${text.slice(0, at)}${next}${text.slice(at + block.length)}`;
    current.set(item.block.index, next);
    applied.push(item.id);
  }
  return { body: text, applied: items.filter((item) => applied.includes(item.id)).map((item) => item.id), skipped };
}
