import { startCompletion } from '@codemirror/autocomplete';
import { Compartment, EditorState, type Extension, type StateCommand } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { WikiLink } from '@domain/note-links';
import type { LinkTarget } from '@entities/note';
import { cn } from '@shared/lib/cn';
import { IconButton, Menu, MenuItem, MenuLabel } from '@shared/ui';
import { CALLOUT_CHOICES } from '@shared/ui/markdown';
import {
  Bold,
  Code,
  FlaskConical,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  ListCollapse,
  type LucideIcon,
  MessageSquareQuote,
  Sigma,
  SquareFunction,
  Strikethrough,
  Table,
  TextQuote,
} from 'lucide-react';
import { type MouseEvent, type Ref, useEffect, useImperativeHandle, useRef } from 'react';
import { insertBlock, insertWebLink, insertWikiBrackets, setHeading, toggleLinePrefix, toggleWrap } from '../model/commands';
import type { NoteParts } from '../model/completions';
import { livePreview as livePreviewExtension } from '../model/livePreview';
import { editorExtensions, rowIds } from '../model/setup';

export interface NoteEditorHandle {
  focus: () => void;
  /** Puts the cursor at a place of the text (a heading of the outline) and scrolls to it. */
  jumpTo: (offset: number) => void;
  /** Puts a block (a quote from a PDF, a sketch) on lines of its own after the cursor's line. */
  insertBlock: (text: string) => void;
}

export interface NoteEditorProps {
  value: string;
  onChange: (value: string) => void;
  /** Ctrl/⌘+S. */
  onSave: () => void;
  /** What [[ offers: the student's notes and rows. */
  targets: readonly LinkTarget[];
  /** Ctrl/⌘+click on a [[link]]. */
  onFollowLink: (link: WikiLink) => void;
  /** After `[[Not#`: that note's headings and marked blocks ('' = this note). */
  parts?: (title: string) => NoteParts | null;
  placeholder?: string;
  autoFocus?: boolean;
  /** Typewriter mode: the line being written stays in the middle of the screen. */
  typewriter?: boolean;
  /** Without the formatting toolbar (zen mode). */
  bare?: boolean;
  /** Obsidian's Live Preview: marks hidden and formulas drawn on the lines the cursor is not on. */
  livePreview?: boolean;
  className?: string;
  ref?: Ref<NoteEditorHandle>;
}

/** Live Preview with the row ids it leaves to the cursor's lines, or the plain editor's id hider. */
const previewOf = (on: boolean): Extension => (on ? [livePreviewExtension(), rowIds(true)] : rowIds(false));

/** Keeps the cursor's line in the middle of the view as the text moves under it. */
function typewriterMode(): Extension {
  return [
    EditorView.updateListener.of((update) => {
      if (!update.selectionSet && !update.docChanged) return;
      const view = update.view;
      requestAnimationFrame(() => {
        if (!view.dom.isConnected) return;
        view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' }) });
      });
    }),
    EditorView.theme({ '.cm-content': { paddingBottom: '45vh' } }),
  ];
}

/** A toolbar button that leaves the cursor in the text. */
function Tool({ icon, label, command, onRun }: { icon: LucideIcon; label: string; command: StateCommand; onRun: (command: StateCommand) => void }) {
  return <IconButton size="sm" icon={icon} label={label} onMouseDown={(event: MouseEvent) => event.preventDefault()} onClick={() => onRun(command)} />;
}

const MATH_BLOCK = '$$\n\n$$';
const TABLE = '| Sütun 1 | Sütun 2 |\n| --- | --- |\n|  |  |';

/**
 * The note editor: Markdown as Obsidian writes it, in CodeMirror 6. `[[`
 * opens the link menu (notes, topics, tasks…), `/` the block menu; list marks
 * carry on with Enter; Ctrl/⌘+click follows a link. The text stays plain
 * Markdown — what the assistant, search and the database read.
 */
export default function NoteEditor({
  value,
  onChange,
  onSave,
  targets,
  onFollowLink,
  parts,
  placeholder,
  autoFocus = false,
  typewriter = false,
  bare = false,
  livePreview = false,
  className,
  ref,
}: NoteEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const typewriterSlot = useRef(new Compartment());
  const previewSlot = useRef(new Compartment());
  // The editor is made once; what it calls back reads the latest props.
  const latest = useRef({ onChange, onSave, onFollowLink, targets, parts });
  useEffect(() => {
    latest.current = { onChange, onSave, onFollowLink, targets, parts };
  });

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: editorExtensions({
          targets: () => latest.current.targets,
          parts: (title) => latest.current.parts?.(title) ?? null,
          onChange: (text) => latest.current.onChange(text),
          onSave: () => latest.current.onSave(),
          onFollowLink: (link) => latest.current.onFollowLink(link),
          placeholder: placeholder ?? 'Yazmaya başla… “/” blok menüsünü, “[[” bağlantıları açar.',
        }).concat(typewriterSlot.current.of(typewriter ? typewriterMode() : []), previewSlot.current.of(previewOf(livePreview))),
      }),
    });
    view.current = editor;
    if (autoFocus) {
      editor.focus();
      editor.dispatch({ selection: { anchor: editor.state.doc.length } });
    }
    return () => {
      editor.destroy();
      view.current = null;
    };
    // Made once per mount: the text that comes in later is synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live Preview turned on or off while writing.
  useEffect(() => {
    view.current?.dispatch({ effects: previewSlot.current.reconfigure(previewOf(livePreview)) });
  }, [livePreview]);

  // Typewriter mode turned on or off while writing.
  useEffect(() => {
    view.current?.dispatch({ effects: typewriterSlot.current.reconfigure(typewriter ? typewriterMode() : []) });
  }, [typewriter]);

  // Text set from outside (a draft brought back) replaces the editor's.
  useEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === value) return;
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
  }, [value]);

  useImperativeHandle(ref, () => ({
    focus: () => view.current?.focus(),
    jumpTo: (offset: number) => {
      const editor = view.current;
      if (!editor) return;
      const at = Math.min(offset, editor.state.doc.length);
      editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 80 }) });
      editor.focus();
    },
    insertBlock: (text: string) => {
      const editor = view.current;
      if (!editor) return;
      const line = editor.state.doc.lineAt(editor.state.selection.main.head);
      const before = line.text.trim() === '' ? (line.number > 1 && editor.state.doc.line(line.number - 1).text.trim() !== '' ? '\n' : '') : '\n\n';
      const at = line.text.trim() === '' ? line.from : line.to;
      const insert = `${before}${text}\n`;
      editor.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, scrollIntoView: true });
      editor.focus();
    },
  }));

  const run = (command: StateCommand) => {
    const editor = view.current;
    if (!editor) return;
    command(editor);
    editor.focus();
    if (command === insertWikiBrackets) startCompletion(editor);
  };

  return (
    <div className={cn('flex min-w-0 flex-col', className)}>
      <div role="toolbar" aria-label="Biçim" className={cn('sticky top-0 z-10 flex flex-wrap items-center gap-0.5 border-b border-border bg-surface/95 px-2 py-1 backdrop-blur', bare && 'hidden')}>
        <Tool icon={Heading1} label="Başlık 1 (Ctrl+Alt+1)" command={setHeading(1)} onRun={run} />
        <Tool icon={Heading2} label="Başlık 2 (Ctrl+Alt+2)" command={setHeading(2)} onRun={run} />
        <Tool icon={Heading3} label="Başlık 3 (Ctrl+Alt+3)" command={setHeading(3)} onRun={run} />
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <Tool icon={Bold} label="Kalın (Ctrl+B)" command={toggleWrap('**')} onRun={run} />
        <Tool icon={Italic} label="İtalik (Ctrl+I)" command={toggleWrap('*')} onRun={run} />
        <Tool icon={Strikethrough} label="Üstü çizili (Ctrl+Shift+X)" command={toggleWrap('~~')} onRun={run} />
        <Tool icon={Code} label="Satır içi kod (Ctrl+E)" command={toggleWrap('`')} onRun={run} />
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <Tool icon={List} label="Madde listesi (Ctrl+Shift+8)" command={toggleLinePrefix('- ')} onRun={run} />
        <Tool icon={ListOrdered} label="Numaralı liste (Ctrl+Shift+7)" command={toggleLinePrefix('1. ')} onRun={run} />
        <Tool icon={ListChecks} label="Yapılacak (işaretlemek için Ctrl+Enter)" command={toggleLinePrefix('- [ ] ')} onRun={run} />
        <Tool icon={TextQuote} label="Alıntı" command={toggleLinePrefix('> ')} onRun={run} />
        <Menu
          label="Kutu ekle"
          trigger={(props) => <IconButton {...props} size="sm" icon={MessageSquareQuote} label="Kutu (callout) ekle" />}
        >
          <MenuLabel>Kutu</MenuLabel>
          {CALLOUT_CHOICES.map((choice) => (
            <MenuItem key={choice.type} onSelect={() => run(insertBlock(`> [!${choice.type}] ${choice.label}\n> `))}>
              {choice.label}
            </MenuItem>
          ))}
        </Menu>
        <Tool icon={ListCollapse} label="Açılır blok (gizli cevap)" command={insertBlock('> [!soru]- Soru\n> ', '> [!soru]- '.length)} onRun={run} />
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <Tool icon={Sigma} label="Satır içi formül (Ctrl+M)" command={toggleWrap('$')} onRun={run} />
        <Tool icon={SquareFunction} label="Formül bloğu" command={insertBlock(MATH_BLOCK, 3)} onRun={run} />
        <Tool icon={FlaskConical} label="Kimya formülü (\ce)" command={toggleWrap('$\\ce{', '}$')} onRun={run} />
        <Tool icon={Table} label="Tablo" command={insertBlock(TABLE, 2)} onRun={run} />
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        <Tool icon={Link2} label="Not ya da konu bağla (Ctrl+Shift+K)" command={insertWikiBrackets} onRun={run} />
        <Tool icon={Link} label="Web bağlantısı (Ctrl+K)" command={insertWebLink} onRun={run} />
      </div>
      <div ref={host} className="min-w-0 flex-1" />
    </div>
  );
}
