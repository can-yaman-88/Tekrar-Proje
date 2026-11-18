import { type EditorState, type Extension, RangeSet } from '@codemirror/state';
import { EditorView, gutter, GutterMarker } from '@codemirror/view';
import { type NoteBlock, noteBlocks } from '@domain/note-blocks';

/**
 * Notion's drag handle, in Markdown: a ⋮⋮ beside the first line of every
 * block (a paragraph, a list, a quote, a table, a code or formula block, a
 * heading). Dragged, the whole block goes where it is dropped — between two
 * blocks, never into the middle of one. Alt+↑/↓ moves lines one by one.
 */
const MIME = 'application/x-tekrar-block';

class HandleMarker extends GutterMarker {
  constructor(readonly from: number) {
    super();
  }
  override eq(other: HandleMarker): boolean {
    return other.from === this.from;
  }
  override toDOM(view: EditorView): Node {
    const handle = document.createElement('span');
    handle.className = 'cm-block-handle';
    handle.textContent = '⋮⋮';
    handle.draggable = true;
    handle.title = 'Bloğu sürükle';
    handle.setAttribute('aria-hidden', 'true');
    handle.addEventListener('dragstart', (event) => {
      const block = blockStartingAt(view.state, this.from);
      if (!block || !event.dataTransfer) return;
      event.dataTransfer.setData(MIME, JSON.stringify({ from: block.from, to: block.to }));
      event.dataTransfer.setData('text/plain', block.text);
      event.dataTransfer.effectAllowed = 'move';
    });
    return handle;
  }
}

function blockStartingAt(state: EditorState, from: number): NoteBlock | null {
  return noteBlocks(state.doc.toString()).find((block) => block.from === from) ?? null;
}

/**
 * Where a block dropped at `pos` lands: before the block under it when the
 * drop is in its upper half, after it otherwise; between blocks it stays.
 */
export function dropTarget(blocks: readonly NoteBlock[], pos: number, upperHalf: boolean): number {
  const under = blocks.find((block) => pos >= block.from && pos <= block.to);
  if (under) return upperHalf ? under.from : under.to;
  const next = blocks.find((block) => block.from > pos);
  return next ? next.from : (blocks.at(-1)?.to ?? 0);
}

/** The changes that move the text [from, to) to `target`, keeping one blank line between blocks. */
export function moveBlock(text: string, from: number, to: number, target: number): { from: number; to?: number; insert: string }[] | null {
  const block = text.slice(from, to);
  // The block takes the blank line after it along (or the one before, at the end of the text).
  let cutFrom = from;
  let cutTo = to;
  if (text.slice(to, to + 2) === '\n\n') cutTo = to + 2;
  else if (text.slice(to, to + 1) === '\n') cutTo = to + 1;
  else if (from >= 2 && text.slice(from - 2, from) === '\n\n') cutFrom = from - 1;
  // Dropped where it already is: nothing moves.
  if (target >= cutFrom && target <= cutTo) return null;
  const insert = target === 0 ? `${block}\n\n` : target >= text.length ? `\n\n${block}` : text.slice(target - 1, target) === '\n' ? `${block}\n\n` : `\n\n${block}`;
  return [
    { from: cutFrom, to: cutTo, insert: '' },
    { from: target, insert },
  ];
}

const handles = gutter({
  class: 'cm-block-gutter',
  markers: (view) => {
    const blocks = noteBlocks(view.state.doc.toString());
    return RangeSet.of(blocks.map((block) => new HandleMarker(block.from).range(view.state.doc.lineAt(block.from).from)));
  },
  initialSpacer: () => new HandleMarker(-1),
});

const dropping = EditorView.domEventHandlers({
  dragover: (event) => {
    if (!event.dataTransfer?.types.includes(MIME)) return false;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    return false;
  },
  drop: (event, view) => {
    const raw = event.dataTransfer?.getData(MIME);
    if (!raw) return false;
    event.preventDefault();
    let source: { from: number; to: number };
    try {
      source = JSON.parse(raw) as { from: number; to: number };
    } catch {
      return true;
    }
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos === null) return true;
    const text = view.state.doc.toString();
    const blocks = noteBlocks(text);
    const under = blocks.find((block) => pos >= block.from && pos <= block.to);
    let upper = true;
    if (under) {
      const top = view.coordsAtPos(under.from)?.top ?? 0;
      const bottom = view.coordsAtPos(under.to)?.bottom ?? top;
      upper = event.clientY < (top + bottom) / 2;
    }
    const changes = moveBlock(text, source.from, source.to, dropTarget(blocks, pos, upper));
    if (changes) view.dispatch({ changes, userEvent: 'move.drop', scrollIntoView: true });
    return true;
  },
});

const handleTheme = EditorView.theme({
  '.cm-block-gutter': { backgroundColor: 'transparent', border: 'none' },
  '.cm-block-gutter .cm-gutterElement': { padding: '0 0 0 4px' },
  '.cm-block-handle': {
    display: 'inline-block',
    width: '14px',
    color: 'var(--fg-subtle)',
    cursor: 'grab',
    opacity: '0',
    letterSpacing: '-3px',
    fontSize: '13px',
    userSelect: 'none',
    transition: 'opacity 120ms',
  },
  '.cm-line:hover ~ .cm-block-handle, .cm-gutterElement:hover .cm-block-handle, .cm-block-handle:focus': { opacity: '1' },
  '&:hover .cm-block-handle': { opacity: '0.45' },
  '.cm-block-handle:hover': { opacity: '1 !important', color: 'var(--primary)' },
});

/** Block handles and dropping blocks between blocks. */
export function blockDrag(): Extension {
  return [handles, dropping, handleTheme];
}
