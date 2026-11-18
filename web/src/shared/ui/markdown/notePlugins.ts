import { clozeMarks } from '@domain/note-cloze';
import { foldTr, parseWikiLinks, type WikiLink, wikiLinkLabel } from '@domain/note-links';
import {
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  ClipboardList,
  FileText,
  FlaskConical,
  GraduationCap,
  HelpCircle,
  Info,
  Lightbulb,
  ListTodo,
  type LucideIcon,
  Quote,
  Sigma,
  StickyNote,
  XCircle,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// [[links]]
// ---------------------------------------------------------------------------

/** A [[link]] turned into a Markdown link the renderer finds again by number. */
export const WIKI_HREF = 'wiki:';

const escapeLabel = (label: string): string => label.replace(/([\\[\]*_`|<>])/g, '\\$1');

/**
 * A note's [[links]] as ordinary Markdown links — `[shown](wiki:3)` — so the
 * parser never splits them (an underscore in a title, a table's bars); the
 * renderer draws link 3 of `links`. Links in code stay text.
 */
export function withWikiLinks(text: string): { text: string; links: WikiLink[] } {
  const links = parseWikiLinks(text);
  if (links.length === 0) return { text, links };
  let out = '';
  let last = 0;
  links.forEach((link, index) => {
    out += `${text.slice(last, link.from)}[${escapeLabel(wikiLinkLabel(link)) || '…'}](${WIKI_HREF}${index})`;
    last = link.to;
  });
  return { text: out + text.slice(last), links };
}

// ---------------------------------------------------------------------------
// Blanks: {{gizli}}
// ---------------------------------------------------------------------------

/** A blank turned into a Markdown link the renderer draws as a hidden answer. */
export const CLOZE_HREF = 'cloze:';

/** Brackets outside formulas escaped, so a blank's text stays inside its link; formulas untouched. */
function escapeOutsideMath(text: string): string {
  return text
    .split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(/([[\]])/g, '\\$1')))
    .join('');
}

/**
 * A note's blanks as Markdown links — `[gizli](cloze:)` — so what they hide
 * (a formula too) is parsed as Markdown and drawn hidden until tapped. A
 * [[link]] inside a blank reads as its words.
 */
export function withClozes(text: string): string {
  const marks = clozeMarks(text);
  if (marks.length === 0) return text;
  let out = '';
  let last = 0;
  for (const mark of marks) {
    const answer = mark.answer.replace(/!?\[\[([^[\]|\n]*\|)?([^[\]\n]+)\]\]/g, '$2');
    out += `${text.slice(last, mark.from)}[${escapeOutsideMath(answer)}](${CLOZE_HREF})`;
    last = mark.to;
  }
  return out + text.slice(last);
}

// ---------------------------------------------------------------------------
// Callouts: Obsidian's `> [!tip] Title`, folded shut with `-`, open with `+`
// ---------------------------------------------------------------------------

export type CalloutTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

interface CalloutKind {
  label: string;
  tone: CalloutTone;
  icon: LucideIcon;
}

const KINDS: Record<string, CalloutKind> = {
  note: { label: 'Not', tone: 'neutral', icon: StickyNote },
  info: { label: 'Bilgi', tone: 'primary', icon: Info },
  tip: { label: 'İpucu', tone: 'success', icon: Lightbulb },
  important: { label: 'Önemli', tone: 'primary', icon: Info },
  warning: { label: 'Dikkat', tone: 'warning', icon: AlertTriangle },
  danger: { label: 'Hata', tone: 'danger', icon: XCircle },
  question: { label: 'Soru', tone: 'primary', icon: HelpCircle },
  example: { label: 'Örnek', tone: 'neutral', icon: FlaskConical },
  quote: { label: 'Alıntı', tone: 'neutral', icon: Quote },
  success: { label: 'Tamam', tone: 'success', icon: CheckCircle2 },
  summary: { label: 'Özet', tone: 'neutral', icon: ClipboardList },
  formula: { label: 'Formül', tone: 'primary', icon: Sigma },
  exam: { label: 'Sınav', tone: 'warning', icon: GraduationCap },
  definition: { label: 'Tanım', tone: 'primary', icon: BookMarked },
  theorem: { label: 'Teorem', tone: 'primary', icon: FileText },
  todo: { label: 'Yapılacak', tone: 'primary', icon: ListTodo },
};

/** The icon of a callout type ("tip"), as its title shows it. */
export const calloutIcon = (id: unknown): LucideIcon => (typeof id === 'string' ? KINDS[id]?.icon : undefined) ?? StickyNote;

/** Obsidian's names and Turkish ones, folded (uyarı → uyari). */
const ALIASES: Record<string, string> = {
  not: 'note',
  bilgi: 'info',
  hint: 'tip',
  ipucu: 'tip',
  onemli: 'important',
  caution: 'warning',
  attention: 'warning',
  uyari: 'warning',
  dikkat: 'warning',
  error: 'danger',
  failure: 'danger',
  fail: 'danger',
  missing: 'danger',
  bug: 'danger',
  hata: 'danger',
  faq: 'question',
  help: 'question',
  soru: 'question',
  ornek: 'example',
  cite: 'quote',
  alinti: 'quote',
  check: 'success',
  done: 'success',
  tamam: 'success',
  abstract: 'summary',
  tldr: 'summary',
  ozet: 'summary',
  formul: 'formula',
  sinav: 'exam',
  tanim: 'definition',
  teorem: 'theorem',
  yapilacak: 'todo',
};

/** The callout a `[!type]` names; an unknown type is a plain note box with its own word as title. */
export function calloutKind(type: string): { id: string } & CalloutKind {
  const folded = foldTr(type.trim());
  const id = KINDS[folded] ? folded : (ALIASES[folded] ?? null);
  const kind = id ? KINDS[id] : undefined;
  if (id && kind) return { id, ...kind };
  return { id: 'note', ...(KINDS.note as CalloutKind), label: type.trim() || 'Not' };
}

/** The callout types the editor offers, in the words the student writes. */
export const CALLOUT_CHOICES: readonly { type: string; label: string }[] = [
  { type: 'bilgi', label: 'Bilgi' },
  { type: 'ipucu', label: 'İpucu' },
  { type: 'dikkat', label: 'Dikkat' },
  { type: 'hata', label: 'Sık yapılan hata' },
  { type: 'sinav', label: 'Sınav notu' },
  { type: 'formul', label: 'Formül' },
  { type: 'tanim', label: 'Tanım' },
  { type: 'ornek', label: 'Örnek' },
  { type: 'soru', label: 'Soru' },
];

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

const CALLOUT = /^\[!([\p{L}\p{N}_-]+)\]([+-]?)[ \t]*/u;

/** A blockquote that opens with `[!type]` becomes a callout box (a `details` when it folds). */
function toCallout(quote: MdNode): void {
  const first = quote.children?.[0];
  const head = first?.type === 'paragraph' ? first.children?.[0] : undefined;
  if (!first?.children || head?.type !== 'text' || !head.value) return;
  const match = CALLOUT.exec(head.value);
  if (!match) return;
  const kind = calloutKind(match[1] ?? '');
  const fold = match[2] ?? '';
  head.value = head.value.slice(match[0].length);

  // The title is the rest of the first line; what follows it is the box's text.
  const title: MdNode[] = [];
  const rest: MdNode[] = [];
  let inTitle = true;
  for (const node of first.children) {
    if (!inTitle) {
      rest.push(node);
    } else if (node.type === 'text' && node.value?.includes('\n')) {
      const at = node.value.indexOf('\n');
      if (at > 0) title.push({ type: 'text', value: node.value.slice(0, at) });
      if (node.value.length > at + 1) rest.push({ type: 'text', value: node.value.slice(at + 1) });
      inTitle = false;
    } else if (node.type === 'break') {
      inTitle = false;
    } else {
      title.push(node);
    }
  }
  const hasTitle = title.some((node) => node.type !== 'text' || (node.value ?? '').trim() !== '');
  const body: MdNode[] = [...(rest.length > 0 ? [{ type: 'paragraph', children: rest }] : []), ...(quote.children ?? []).slice(1)];

  quote.data = {
    hName: fold ? 'details' : 'div',
    hProperties: { className: ['callout', `callout-${kind.tone}`], dataCallout: kind.id, ...(fold === '+' ? { open: true } : {}) },
  };
  quote.children = [
    {
      type: 'paragraph',
      children: hasTitle ? title : [{ type: 'text', value: kind.label }],
      data: { hName: fold ? 'summary' : 'div', hProperties: { className: ['callout-title'], dataCallout: kind.id } },
    },
    ...(body.length > 0 ? [{ type: 'calloutBody', children: body, data: { hName: 'div', hProperties: { className: ['callout-body'] } } }] : []),
  ];
}

export function remarkCallouts() {
  return (tree: MdNode) => {
    const walk = (node: MdNode) => {
      for (const child of node.children ?? []) {
        if (child.type === 'blockquote') toCallout(child);
        walk(child);
      }
    };
    walk(tree);
  };
}

// ---------------------------------------------------------------------------
// Headings that fold their section away
// ---------------------------------------------------------------------------

interface HNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HNode[];
}

/** Each heading at the top of the text takes what follows it, up to the next heading as high, into a section. */
export function rehypeSections() {
  return (tree: HNode) => {
    const out: HNode[] = [];
    const open: { level: number; node: HNode }[] = [];
    for (const child of tree.children ?? []) {
      const level = child.type === 'element' && /^h[1-6]$/.test(child.tagName ?? '') ? Number(child.tagName?.[1]) : 0;
      if (level > 0) {
        while (open.length > 0 && (open[open.length - 1]?.level ?? 0) >= level) open.pop();
        const section: HNode = { type: 'element', tagName: 'section', properties: { className: ['md-section'] }, children: [child] };
        (open[open.length - 1]?.node.children ?? out).push(section);
        open.push({ level, node: section });
      } else {
        (open[open.length - 1]?.node.children ?? out).push(child);
      }
    }
    tree.children = out;
  };
}
