// A note's blocks — what the student sees as one piece: a paragraph, a
// heading, a list, a quote or callout, a table, a fenced code block, a $$
// formula block. Blank lines part them; a code or formula block holds its
// blank lines. Shared by the web app (block ids `^abc` and `![[Not#^abc]]`
// embeds, drag-and-drop) and the note-coach function (the Feynman check
// remarks on blocks B1, B2…).

export type NoteBlockKind = 'heading' | 'paragraph' | 'list' | 'quote' | 'table' | 'code' | 'math';

export interface NoteBlock {
  /** Its place among the note's blocks, from 0. */
  index: number;
  kind: NoteBlockKind;
  /** Where it stands in the text: from its first character to the end of its last line (the newline after it not included). */
  from: number;
  to: number;
  text: string;
  /** Its id when its last line ends with ` ^abc` (Obsidian's block id), else null. */
  id: string | null;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}#{1,6}[ \t]+\S/;
const LIST = /^\s*([-*+]|\d+[.)])\s/;
const BLOCK_ID = /(?:^|\s)\^([A-Za-z0-9][A-Za-z0-9-]{0,39})\s*$/;

/** The id a block's last line gives it (` ^abc`), or null. */
export function blockIdOf(text: string): string | null {
  const last = text.trimEnd().split('\n').at(-1) ?? '';
  return BLOCK_ID.exec(last)?.[1] ?? null;
}

/** A block's text without its id mark, as it reads. */
export function withoutBlockId(text: string): string {
  const lines = text.split('\n');
  const last = lines.length - 1;
  lines[last] = (lines[last] ?? '').replace(/\s*\^[A-Za-z0-9][A-Za-z0-9-]{0,39}\s*$/, '');
  return lines.join('\n');
}

function kindOf(line: string): NoteBlockKind {
  if (HEADING.test(line)) return 'heading';
  if (/^\s{0,3}>/.test(line)) return 'quote';
  if (LIST.test(line)) return 'list';
  if (/^\s*\|/.test(line)) return 'table';
  return 'paragraph';
}

/** The note's blocks in order. */
export function noteBlocks(text: string): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  const lines = text.split('\n');
  let offset = 0;
  let open: { kind: NoteBlockKind; from: number; to: number } | null = null;
  let fence: string | null = null;
  let math = false;

  const close = () => {
    if (!open) return;
    const body = text.slice(open.from, open.to);
    blocks.push({ index: blocks.length, kind: open.kind, from: open.from, to: open.to, text: body, id: blockIdOf(body) });
    open = null;
  };

  for (const line of lines) {
    const start = offset;
    const end = offset + line.length;
    offset = end + 1;

    if (fence !== null) {
      if (open) open.to = end;
      const mark = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) {
        fence = null;
        close();
      }
      continue;
    }
    if (math) {
      if (open) open.to = end;
      if (line.includes('$$')) {
        math = false;
        close();
      }
      continue;
    }
    if (line.trim() === '') {
      close();
      continue;
    }
    const fenceMark = FENCE.exec(line)?.[1];
    if (fenceMark) {
      close();
      open = { kind: 'code', from: start, to: end };
      fence = fenceMark;
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith('$$') && (trimmed === '$$' || !trimmed.slice(2).includes('$$'))) {
      close();
      open = { kind: 'math', from: start, to: end };
      math = true;
      continue;
    }
    if (HEADING.test(line)) {
      close();
      open = { kind: 'heading', from: start, to: end };
      close();
      continue;
    }
    const kind = kindOf(line);
    // A quote or a table ends where its marks end; a quote, a table or a list breaks into a paragraph.
    const breaks =
      open !== null &&
      (((open.kind === 'quote' || open.kind === 'table') && kind !== open.kind) ||
        ((kind === 'quote' || kind === 'table') && kind !== open.kind) ||
        (kind === 'list' && open.kind === 'paragraph'));
    if (breaks) close();
    if (open === null) open = { kind, from: start, to: end };
    else open.to = end;
  }
  close();
  return blocks;
}

/** A short id for a new block mark: six letters and digits, not one the note already uses. */
export function newBlockId(taken: ReadonlySet<string>, random: () => number = Math.random): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  for (;;) {
    let id = '';
    for (let i = 0; i < 6; i++) id += alphabet[Math.floor(random() * alphabet.length)] ?? 'a';
    if (!taken.has(id)) return id;
  }
}

/** The block a `^abc` id marks, read without its mark — what `![[Not#^abc]]` shows — or null. */
export function blockById(text: string, id: string): string | null {
  const wanted = id.replace(/^\^/, '').trim();
  if (!wanted) return null;
  const block = noteBlocks(text).find((one) => one.id === wanted);
  return block ? withoutBlockId(block.text) : null;
}

/** The text with every block id mark (` ^abc` closing a block) taken out, as the reading view shows it. */
export function hideBlockIds(text: string): string {
  if (!text.includes('^')) return text;
  const blocks = noteBlocks(text).filter((block) => block.id !== null);
  let out = text;
  for (const block of [...blocks].reverse()) {
    out = `${out.slice(0, block.from)}${withoutBlockId(block.text)}${out.slice(block.to)}`;
  }
  return out;
}
