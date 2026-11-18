import { syntaxTree } from '@codemirror/language';
import { type EditorState, type Extension, type Range, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import { clozeMarks } from '@domain/note-cloze';
import { codeRanges, parseWikiLinks, wikiLinkLabel } from '@domain/note-links';
import katex from 'katex';
import 'katex/dist/katex.min.css';

/**
 * Obsidian's Live Preview in CodeMirror: on every line the cursor is not on,
 * Markdown's marks step aside — `#`, `**`, `` ` ``, `[…](url)`, `> ` — and
 * what they stand for shows: formulas drawn, to-do boxes to tick, [[links]]
 * as their names, {{blanks}} as hidden answers. The line being written shows
 * its Markdown whole, so nothing is ever edited blind.
 */

const MATH_INLINE = /\$\$[^$\n]+?\$\$|\$[^$\n]+?\$/g;

/** Lines a selection touches: their Markdown stays as written. */
function activeLines(state: EditorState): Set<number> {
  const lines = new Set<number>();
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number;
    const last = state.doc.lineAt(range.to).number;
    for (let line = first; line <= last; line++) lines.add(line);
  }
  return lines;
}

class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly display: boolean,
  ) {
    super();
  }
  override eq(other: MathWidget): boolean {
    return other.tex === this.tex && other.display === this.display;
  }
  toDOM(): HTMLElement {
    const box = document.createElement(this.display ? 'div' : 'span');
    box.className = this.display ? 'cm-lp-math-block' : 'cm-lp-math';
    try {
      katex.render(this.tex, box, { throwOnError: false, displayMode: this.display, strict: 'ignore', output: 'htmlAndMathml' });
    } catch {
      box.textContent = this.tex;
    }
    return box;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly at: number,
  ) {
    super();
  }
  override eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked && other.at === this.at;
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'cm-lp-task';
    box.checked = this.checked;
    box.setAttribute('aria-label', this.checked ? 'Yapıldı' : 'Yapılacak');
    box.addEventListener('mousedown', (event) => event.preventDefault());
    box.addEventListener('click', () => {
      // "[ ]" ↔ "[x]": the middle character of the marker.
      view.dispatch({ changes: { from: this.at + 1, to: this.at + 2, insert: this.checked ? ' ' : 'x' } });
    });
    return box;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

class LabelWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly className: string,
  ) {
    super();
  }
  override eq(other: LabelWidget): boolean {
    return other.text === this.text && other.className === this.className;
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = this.className;
    span.textContent = this.text;
    return span;
  }
}

class RuleWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    const rule = document.createElement('span');
    rule.className = 'cm-lp-hr';
    return rule;
  }
}

const hide = Decoration.replace({});

function inlineDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  const active = activeLines(state);
  const out: Range<Decoration>[] = [];
  const isActive = (pos: number) => active.has(state.doc.lineAt(pos).number);

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name;
        if (name === 'FencedCode' || name === 'CodeBlock') return false;
        if (isActive(node.from)) return;
        switch (name) {
          case 'HeaderMark': {
            const after = state.sliceDoc(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to;
            if (node.node.parent?.name.startsWith('ATXHeading')) out.push(hide.range(node.from, after));
            return;
          }
          case 'EmphasisMark':
          case 'StrikethroughMark':
            out.push(hide.range(node.from, node.to));
            return;
          case 'CodeMark':
            if (node.node.parent?.name === 'InlineCode') out.push(hide.range(node.from, node.to));
            return;
          case 'LinkMark':
          case 'URL':
            if (node.node.parent?.name === 'Link') out.push(hide.range(node.from, node.to));
            return;
          case 'QuoteMark': {
            const after = state.sliceDoc(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to;
            out.push(hide.range(node.from, after));
            out.push(Decoration.line({ class: 'cm-lp-quote' }).range(state.doc.lineAt(node.from).from));
            return;
          }
          case 'TaskMarker': {
            const checked = /x/i.test(state.sliceDoc(node.from, node.to));
            out.push(Decoration.replace({ widget: new CheckboxWidget(checked, node.from) }).range(node.from, node.to));
            const item = node.node.parent?.parent;
            const mark = item?.getChild('ListMark');
            if (mark) out.push(hide.range(mark.from, Math.min(node.from, mark.to + 1)));
            return;
          }
          case 'HorizontalRule':
            out.push(Decoration.replace({ widget: new RuleWidget() }).range(node.from, node.to));
            return;
        }
      },
    });

    // Formulas, [[links]] and {{blanks}} are not Markdown's own: read from the text, code left alone.
    const text = state.sliceDoc(from, to);
    const code = codeRanges(text);
    const inCode = (at: number) => code.some(([start, end]) => at >= start && at < end);
    for (const match of text.matchAll(MATH_INLINE)) {
      const at = match.index ?? 0;
      if (inCode(at) || isActive(from + at)) continue;
      const raw = match[0];
      const display = raw.startsWith('$$');
      const tex = display ? raw.slice(2, -2) : raw.slice(1, -1);
      if (!tex.trim()) continue;
      out.push(Decoration.replace({ widget: new MathWidget(tex, false) }).range(from + at, from + at + raw.length));
    }
    for (const link of parseWikiLinks(text)) {
      if (isActive(from + link.from)) continue;
      const label = wikiLinkLabel(link);
      out.push(
        Decoration.replace({ widget: new LabelWidget(`${link.embed ? '⧉ ' : ''}${label}`, link.kind === 'note' || link.kind === 'heading' ? 'cm-lp-wikilink' : 'cm-lp-rowlink') }).range(
          from + link.from,
          from + link.to,
        ),
      );
    }
    for (const blank of clozeMarks(text)) {
      if (isActive(from + blank.from)) continue;
      out.push(hide.range(from + blank.from, from + blank.from + 2));
      out.push(Decoration.mark({ class: 'cm-lp-cloze' }).range(from + blank.from + 2, from + blank.to - 2));
      out.push(hide.range(from + blank.to - 2, from + blank.to));
    }
  }
  return Decoration.set(out, true);
}

const inlinePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = inlineDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = inlineDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** `$$` … `$$` on lines of their own, drawn as the formula while the cursor is outside them (a block: a state field's job). */
function mathBlocks(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  const active = activeLines(state);
  const text = state.doc.toString();
  const code = codeRanges(text);
  for (const match of text.matchAll(/^[ \t]*\$\$[ \t]*\n([\s\S]*?)\n[ \t]*\$\$[ \t]*$/gm)) {
    const from = match.index ?? 0;
    const to = from + match[0].length;
    if (code.some(([start, end]) => from >= start && from < end)) continue;
    const first = state.doc.lineAt(from).number;
    const last = state.doc.lineAt(to).number;
    let touched = false;
    for (let line = first; line <= last; line++) if (active.has(line)) touched = true;
    if (touched || !(match[1] ?? '').trim()) continue;
    out.push(Decoration.replace({ widget: new MathWidget(match[1] ?? '', true), block: true }).range(from, to));
  }
  return Decoration.set(out, true);
}

const blockPreview = StateField.define<DecorationSet>({
  create: (state) => mathBlocks(state),
  update: (value, transaction) => (transaction.docChanged || transaction.selection ? mathBlocks(transaction.state) : value),
  provide: (field) => EditorView.decorations.from(field),
});

const previewTheme = EditorView.theme({
  '.cm-lp-math': { padding: '0 1px' },
  '.cm-lp-math-block': { display: 'block', textAlign: 'center', padding: '6px 0' },
  '.cm-lp-task': { margin: '0 6px 0 2px', verticalAlign: '-2px', accentColor: 'var(--primary)', cursor: 'pointer' },
  '.cm-lp-quote': { borderLeft: '3px solid var(--border-strong)', paddingLeft: '19px !important', color: 'var(--fg-muted)' },
  '.cm-lp-wikilink': {
    color: 'var(--primary)',
    textDecoration: 'underline',
    textDecorationColor: 'color-mix(in oklab, var(--primary) 35%, transparent)',
    textUnderlineOffset: '2px',
  },
  '.cm-lp-rowlink': { backgroundColor: 'var(--surface-muted)', borderRadius: '6px', padding: '0 5px', fontSize: '0.92em', fontWeight: '500' },
  '.cm-lp-cloze': { backgroundColor: 'color-mix(in oklab, var(--primary) 14%, transparent)', borderRadius: '4px', padding: '0 2px' },
  '.cm-lp-hr': { display: 'inline-block', width: '100%', borderTop: '1px solid var(--border-strong)', verticalAlign: 'middle' },
});

/** Live Preview, as one extension to turn on or off. */
export function livePreview(): Extension {
  return [inlinePreview, blockPreview, previewTheme];
}
