import { type Completion, type CompletionSource, pickedCompletion, snippet, startCompletion } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import { linkTitle, noteLinkKey } from '@domain/note-links';
import { foldNoteText, type LinkTarget } from '@entities/note';
import { matchSlash, type SlashCommand } from './slash';

const SECTION: Record<LinkTarget['kind'], { name: string; rank: number }> = {
  note: { name: 'Notlar', rank: 0 },
  topic: { name: 'Konular', rank: 1 },
  course: { name: 'Dersler', rank: 2 },
  exam: { name: 'Sınavlar', rank: 3 },
  task: { name: 'Görevler', rank: 4 },
  mistake: { name: 'Hata defteri', rank: 5 },
  file: { name: 'Dosyalar', rank: 6 },
};
const NEW_NOTE = { name: 'Yeni not', rank: 9 };
const PER_KIND = 8;

/**
 * What a [[ query finds, best first in each kind: every word in the name or
 * where it sits (Turkish letters and case aside), a name starting with the
 * query above one that only holds it. An empty query lists the first of each
 * kind as given (notes most recent first).
 */
export function rankTargets(targets: readonly LinkTarget[], query: string, perKind = PER_KIND): LinkTarget[] {
  const words = foldNoteText(query).split(/\s+/).filter(Boolean);
  const scored: { target: LinkTarget; score: number; index: number }[] = [];
  targets.forEach((target, index) => {
    const label = foldNoteText(target.label);
    if (words.length > 0) {
      const haystack = `${label} ${foldNoteText(target.detail)}`;
      if (!words.every((word) => haystack.includes(word))) return;
    }
    const whole = words.join(' ');
    const score = words.length === 0 ? 0 : label === whole ? 0 : label.startsWith(whole) ? 1 : words.every((word) => label.includes(word)) ? 2 : 3;
    scored.push({ target, score, index });
  });
  scored.sort((a, b) => SECTION[a.target.kind].rank - SECTION[b.target.kind].rank || a.score - b.score || a.index - b.index);
  const taken = new Map<string, number>();
  return scored
    .filter(({ target }) => {
      const count = taken.get(target.kind) ?? 0;
      taken.set(target.kind, count + 1);
      return count < perKind;
    })
    .map(({ target }) => target);
}

/** Puts `insert` between the [[ and its ]] (closing it when it is not), the cursor after it. */
function linkApply(insert: string) {
  return (view: EditorView, completion: Completion, from: number, to: number) => {
    const closed = view.state.sliceDoc(to, to + 2) === ']]';
    view.dispatch({
      changes: { from, to: closed ? to + 2 : to, insert: `${insert}]]` },
      selection: { anchor: from + insert.length + 2 },
      annotations: pickedCompletion.of(completion),
      userEvent: 'input.complete',
    });
  };
}

const TYPE: Record<LinkTarget['kind'], string> = {
  note: 'text',
  topic: 'class',
  course: 'namespace',
  exam: 'constant',
  task: 'method',
  mistake: 'keyword',
  file: 'property',
};

/**
 * After `[[`: notes by title, then the student's topics, courses, exams,
 * tasks, mistakes and files. A title that is no note yet can still be
 * linked — it waits for the note that takes it.
 */
export function wikiLinkSource(targets: () => readonly LinkTarget[]): CompletionSource {
  return (context) => {
    const match = context.matchBefore(/\[\[[^[\]\n|#]*$/);
    if (!match) return null;
    const from = match.from + 2;
    const query = match.text.slice(2);
    const ranked = rankTargets(targets(), query);
    const options: Completion[] = ranked.map((target) => ({
      label: target.label,
      detail: target.detail,
      type: TYPE[target.kind],
      section: SECTION[target.kind],
      apply: linkApply(target.insert),
    }));
    const clean = linkTitle(query);
    if (clean && !ranked.some((target) => target.kind === 'note' && foldNoteText(linkTitle(target.label)) === foldNoteText(clean))) {
      options.push({ label: clean, detail: 'henüz böyle bir not yok · bağlantı onu bekler', type: 'text', section: NEW_NOTE, apply: linkApply(clean) });
    }
    return { from, options, filter: false };
  };
}

/** What can follow `#` in a link to a note: its headings, and its blocks that carry an id (`^abc`). */
export interface NoteParts {
  headings: readonly string[];
  blocks: readonly { id: string; preview: string }[];
}

/**
 * After `[[Not#`: that note's headings — and with `#^`, its marked blocks —
 * so a link (or an ![[embed]]) can point at one part. `[[#` offers this
 * note's own headings.
 */
export function wikiPartSource(parts: (title: string) => NoteParts | null): CompletionSource {
  return (context) => {
    const match = context.matchBefore(/\[\[([^[\]\n|#]*)#(\^?)([^[\]\n|#]*)$/);
    if (!match) return null;
    const groups = /\[\[([^[\]\n|#]*)#(\^?)([^[\]\n|#]*)$/.exec(match.text);
    const known = parts((groups?.[1] ?? '').trim());
    if (!known) return null;
    const blockOnly = groups?.[2] === '^';
    const query = foldNoteText(groups?.[3] ?? '');
    const from = match.to - (groups?.[2] ?? '').length - (groups?.[3] ?? '').length;
    const options: Completion[] = [
      ...(blockOnly ? [] : known.headings)
        .filter((heading) => foldNoteText(heading).includes(query))
        .map((heading) => ({ label: heading, type: 'text', section: { name: 'Başlıklar', rank: 0 }, apply: linkApply(linkTitle(heading)) })),
      ...known.blocks
        .filter((block) => foldNoteText(`${block.id} ${block.preview}`).includes(query))
        .map((block) => ({ label: `^${block.id}`, detail: block.preview, type: 'property', section: { name: 'Bloklar', rank: 1 }, apply: linkApply(`^${block.id}`) })),
    ];
    return options.length > 0 ? { from, options, filter: false } : null;
  };
}

/** The key a note is found by in `parts`: a title as a link writes it, folded ('' for this note). */
export const partsKey = (title: string): string => (title.trim() ? noteLinkKey(title) : '');

/** A slash command put in: on a line of its own when it is a block, the [[ menu opened after a link. */
function slashApply(command: SlashCommand) {
  return (view: EditorView, completion: Completion, from: number, to: number) => {
    const fill = snippet(command.make ? command.make(view.state.doc.toString()) : command.snippet);
    const line = view.state.doc.lineAt(from);
    if (command.placement === 'block' && view.state.sliceDoc(line.from, from).trim() !== '') {
      // A block starts its own line: the text before the "/" stays where it was.
      view.dispatch({ changes: { from, to, insert: '\n' }, selection: { anchor: from + 1 } });
      fill(view, completion, from + 1, from + 1);
    } else {
      fill(view, completion, from, to);
    }
    if (command.thenLinks) setTimeout(() => startCompletion(view), 0);
  };
}

/** After "/" at the start of a line or after a space: Notion's block menu, as Markdown. */
export function slashSource(): CompletionSource {
  return (context) => {
    // "/başlık 2": words after the slash, up to a few; a "/" inside a word (km/h) opens nothing.
    const match = context.matchBefore(/(?:^|\s)\/(?:[\p{L}\p{N}][\p{L}\p{N} ]{0,24})?$/u);
    if (!match) return null;
    const slash = match.from + match.text.indexOf('/');
    const query = match.text.slice(match.text.indexOf('/') + 1);
    const commands = matchSlash(query);
    if (commands.length === 0) return null;
    let rank = 0;
    const ranks = new Map<string, number>();
    return {
      from: slash,
      filter: false,
      options: commands.map((command) => {
        if (!ranks.has(command.group)) ranks.set(command.group, rank++);
        return {
          label: `/${command.label}`,
          displayLabel: command.label,
          type: 'keyword',
          section: query ? undefined : { name: command.group, rank: ranks.get(command.group) ?? 0 },
          apply: slashApply(command),
        };
      }),
    };
  };
}
