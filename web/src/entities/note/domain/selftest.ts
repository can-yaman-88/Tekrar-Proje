import { type NoteBlock, noteBlocks, withoutBlockId } from '@domain/note-blocks';
import { clozeMarks, toCardCloze } from '@domain/note-cloze';
import { foldNoteText, plainNoteText } from './note';

const squash = (text: string): string => foldNoteText(text).replace(/\s+/g, ' ').trim();

/**
 * The block a selection of the reading view was made in: the first block
 * whose words hold the selection's start. The selection is rendered text
 * (formulas drawn); the block is the Markdown behind it.
 */
export function blockOfSelection(body: string, selected: string): NoteBlock | null {
  const wanted = squash(selected).slice(0, 40);
  if (wanted.length < 2) return null;
  const blocks = noteBlocks(body);
  return blocks.find((block) => squash(plainNoteText(block.text)).includes(wanted)) ?? blocks.find((block) => squash(block.text).includes(wanted)) ?? null;
}

/** A block's text as a card's: its block id dropped, list and quote marks off each line. */
export function cardTextOf(block: Pick<NoteBlock, 'text' | 'kind'>): string {
  const text = withoutBlockId(block.text);
  if (block.kind === 'quote') return text.replace(/^\s{0,3}>\s?/gm, '').replace(/^\[![\p{L}\p{N}_-]+\][+-]?\s*/u, '').trim();
  if (block.kind === 'heading') return text.replace(/^\s{0,3}#{1,6}\s+/, '').trim();
  return text.trim();
}

/** Every block with blanks, as the cloze card it makes ({{x}} → {{c1::x}}). */
export function clozeCardsOf(body: string): { blockIndex: number; text: string; blanks: number }[] {
  return noteBlocks(body).flatMap((block) => {
    const blanks = clozeMarks(block.text).length;
    return blanks > 0 ? [{ blockIndex: block.index, text: toCardCloze(cardTextOf(block)), blanks }] : [];
  });
}

/** How many blanks a note holds. */
export const blankCount = (body: string): number => clozeMarks(body).length;
