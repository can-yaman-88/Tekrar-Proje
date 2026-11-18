import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, startCompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { deleteMarkupBackward, insertNewlineContinueMarkup, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, LanguageSupport, syntaxHighlighting } from '@codemirror/language';
import { EditorState, type Extension, Prec, RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  dropCursor,
  EditorView,
  keymap,
  MatchDecorator,
  placeholder,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { type NoteRowKind, parseWikiLinks, ROW_KIND_WORD, type WikiLink } from '@domain/note-links';
import type { LinkTarget } from '@entities/note';
import { tags as t } from '@lezer/highlight';
import { insertWebLink, insertWikiBrackets, setHeading, toggleLinePrefix, toggleTask, toggleWrap } from './commands';
import { blockDrag } from './blockDrag';
import { type NoteParts, slashSource, wikiLinkSource, wikiPartSource } from './completions';

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** Colours from the app's own tokens, so light, dark and neon all hold. */
const theme = EditorView.theme({
  '&': { color: 'var(--fg)', backgroundColor: 'transparent', fontSize: '15px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.7', overflow: 'visible' },
  '.cm-content': { padding: '18px 0 40vh', caretColor: 'var(--primary)', minHeight: '50dvh' },
  '.cm-line': { padding: '0 22px 0 6px' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--primary)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'color-mix(in oklab, var(--primary) 24%, transparent) !important',
  },
  '.cm-placeholder': { color: 'var(--fg-subtle)', fontStyle: 'normal' },
  '.cm-wikilink': { color: 'var(--primary)', textDecoration: 'underline', textDecorationColor: 'color-mix(in oklab, var(--primary) 35%, transparent)' },
  '.cm-math': { color: 'var(--success)', fontFamily: MONO, fontSize: '0.92em' },
  '.cm-rowkind': {
    display: 'inline-block',
    margin: '0 4px 0 1px',
    padding: '0 5px',
    borderRadius: '5px',
    fontSize: '0.75em',
    lineHeight: '1.5',
    verticalAlign: '1px',
    backgroundColor: 'var(--primary-muted)',
    color: 'var(--primary)',
    textDecoration: 'none',
  },
  '.cm-tooltip': {
    border: '1px solid var(--border)',
    backgroundColor: 'var(--surface)',
    borderRadius: '12px',
    boxShadow: 'var(--shadow-raised)',
    overflow: 'hidden',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'inherit', maxHeight: '20rem', minWidth: '18rem', padding: '4px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '5px 10px', borderRadius: '8px', lineHeight: '1.3' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--primary-muted)', color: 'var(--fg)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > completion-section': {
    padding: '6px 10px 2px',
    fontSize: '11px',
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    color: 'var(--fg-subtle)',
    borderBottom: 'none',
  },
  '.cm-completionLabel': { fontSize: '14px' },
  '.cm-completionDetail': { display: 'block', marginLeft: '0', fontStyle: 'normal', fontSize: '12px', color: 'var(--fg-muted)' },
  '.cm-completionIcon': { display: 'none' },
  '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '600' },
});

/** Markdown read as a page: headings larger, marks quiet, code and formulas in mono. */
const highlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.45em', fontWeight: '700', lineHeight: '1.4' },
  { tag: t.heading2, fontSize: '1.25em', fontWeight: '650', lineHeight: '1.45' },
  { tag: t.heading3, fontSize: '1.1em', fontWeight: '600' },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '600', color: 'var(--fg-muted)' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--fg-muted)' },
  { tag: t.link, color: 'var(--primary)' },
  { tag: t.url, color: 'var(--fg-subtle)' },
  { tag: t.monospace, fontFamily: MONO, fontSize: '0.92em' },
  { tag: t.quote, color: 'var(--fg-muted)' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--fg-subtle)' },
  { tag: t.list, color: 'var(--fg)' },
]);

/** [[links]] and $formulas$ coloured as they are typed. */
function marker(pattern: RegExp, className: string): Extension {
  const decorator = new MatchDecorator({ regexp: pattern, decoration: Decoration.mark({ class: className }) });
  return ViewPlugin.define((view) => ({
    decorations: decorator.createDeco(view),
    update(this: { decorations: ReturnType<typeof decorator.createDeco> }, update: ViewUpdate) {
      this.decorations = decorator.updateDeco(update, this.decorations);
    },
  }), { decorations: (plugin) => plugin.decorations });
}

/** "konu", "görev": what stands in for a row link's id while the cursor is elsewhere. */
class RowKindWidget extends WidgetType {
  constructor(readonly kind: NoteRowKind) {
    super();
  }
  override eq(other: RowKindWidget): boolean {
    return other.kind === this.kind;
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-rowkind';
    span.textContent = ROW_KIND_WORD[this.kind];
    return span;
  }
}

const ROW_LINK = /\[\[(course|topic|task|exam|mistake|file):[0-9a-f-]{36}\|/gi;

/**
 * `[[topic:<id>|Gauss]]` reads `[[konu Gauss]]` — whole again as soon as the
 * cursor steps into it. With Live Preview on, only the cursor's own lines
 * are left to this (the preview draws the others as names).
 */
function hiddenRowIds(view: EditorView, onlyActiveLines: boolean): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { state } = view;
  const active = new Set(state.selection.ranges.flatMap((range) => [state.doc.lineAt(range.from).number, state.doc.lineAt(range.to).number]));
  for (const { from, to } of view.visibleRanges) {
    for (const match of state.sliceDoc(from, to).matchAll(ROW_LINK)) {
      const start = from + (match.index ?? 0);
      if (onlyActiveLines && !active.has(state.doc.lineAt(start).number)) continue;
      const idEnd = start + match[0].length;
      const line = state.doc.lineAt(start);
      const close = state.sliceDoc(idEnd, line.to).indexOf(']]');
      const linkEnd = close < 0 ? idEnd : idEnd + close + 2;
      if (state.selection.ranges.some((range) => range.from <= linkEnd && range.to >= start)) continue;
      builder.add(start + 2, idEnd, Decoration.replace({ widget: new RowKindWidget((match[1] ?? 'topic').toLowerCase() as NoteRowKind) }));
    }
  }
  return builder.finish();
}

/** The row-id hider, on every line or only on the cursor's (under Live Preview). */
export function rowIds(onlyActiveLines: boolean): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = hiddenRowIds(view, onlyActiveLines);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) this.decorations = hiddenRowIds(update.view, onlyActiveLines);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}

/** The [[link]] under a document position, if any. */
export function linkAt(state: EditorState, pos: number): WikiLink | null {
  const line = state.doc.lineAt(pos);
  const at = pos - line.from;
  return parseWikiLinks(line.text).find((link) => link.from <= at && at <= link.to) ?? null;
}

export interface EditorHooks {
  targets: () => readonly LinkTarget[];
  /** The headings and marked blocks of the note a link names ('' = this note), for `[[Not#`. */
  parts: (title: string) => NoteParts | null;
  onChange: (value: string) => void;
  onSave: () => void;
  onFollowLink: (link: WikiLink) => void;
  placeholder: string;
}

/**
 * Everything the note editor is made of: Markdown (GitHub's flavour), list
 * marks that carry on with Enter, the [[ and / menus, the shortcuts, and
 * Ctrl/⌘+click to follow a link.
 */
export function editorExtensions(hooks: EditorHooks): Extension[] {
  return [
    history(),
    drawSelection(),
    dropCursor(),
    EditorView.lineWrapping,
    EditorState.allowMultipleSelections.of(true),
    // Markdown with GitHub's tables and task lists — without markdown()'s HTML, CSS and JavaScript
    // support, which a note does not need and which would triple the editor's size.
    new LanguageSupport(markdownLanguage),
    Prec.high(
      keymap.of([
        { key: 'Enter', run: insertNewlineContinueMarkup },
        { key: 'Backspace', run: deleteMarkupBackward },
      ]),
    ),
    // Turkish writes apostrophes after names ("Carnot'un"): only brackets close themselves.
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['(', '[', '{'] } }]),
    closeBrackets(),
    syntaxHighlighting(highlight),
    marker(/!?\[\[[^[\]\n]+\]\]/g, 'cm-wikilink'),
    blockDrag(),
    marker(/\$\$[^$]+\$\$|\$[^$\n]+\$/g, 'cm-math'),
    autocompletion({
      override: [wikiPartSource(hooks.parts), wikiLinkSource(hooks.targets), slashSource()],
      icons: false,
      closeOnBlur: true,
      activateOnTyping: true,
      selectOnOpen: true,
    }),
    placeholder(hooks.placeholder),
    theme,
    keymap.of([
      { key: 'Mod-s', preventDefault: true, run: () => (hooks.onSave(), true) },
      { key: 'Mod-b', run: toggleWrap('**') },
      { key: 'Mod-i', run: toggleWrap('*') },
      { key: 'Mod-e', run: toggleWrap('`') },
      { key: 'Mod-Shift-x', run: toggleWrap('~~') },
      { key: 'Mod-m', run: toggleWrap('$') },
      { key: 'Mod-k', run: insertWebLink },
      { key: 'Mod-Shift-k', run: (view) => (insertWikiBrackets(view), startCompletion(view), true) },
      { key: 'Mod-Alt-1', run: setHeading(1) },
      { key: 'Mod-Alt-2', run: setHeading(2) },
      { key: 'Mod-Alt-3', run: setHeading(3) },
      { key: 'Mod-Shift-8', run: toggleLinePrefix('- ') },
      { key: 'Mod-Shift-7', run: toggleLinePrefix('1. ') },
      { key: 'Mod-Enter', run: toggleTask },
      ...closeBracketsKeymap,
      ...completionKeymap,
      ...historyKeymap,
      ...defaultKeymap,
      indentWithTab,
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) hooks.onChange(update.state.doc.toString());
    }),
    EditorView.domEventHandlers({
      mousedown: (event, view) => {
        if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        const link = pos === null ? null : linkAt(view.state, pos);
        if (!link) return false;
        event.preventDefault();
        hooks.onFollowLink(link);
        return true;
      },
    }),
    EditorView.contentAttributes.of({ 'aria-label': 'Notun metni (Markdown)', spellcheck: 'true', lang: 'tr' }),
  ];
}
