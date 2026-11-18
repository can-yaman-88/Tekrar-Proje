import { EditorSelection, type ChangeSpec, type EditorState, type StateCommand, type Transaction } from '@codemirror/state';

/**
 * The editor's formatting, as CodeMirror state commands: they read the state
 * and dispatch one transaction, so the toolbar, the shortcuts and the tests
 * all go through the same code.
 */

/** `**bold**`, `*italic*`, `` `code` ``, `~~struck~~`, `$math$` around the selection — or taken off it. */
export function toggleWrap(mark: string, close: string = mark): StateCommand {
  return ({ state, dispatch }) => {
    const changes = state.changeByRange((range) => {
      const before = state.sliceDoc(range.from - mark.length, range.from);
      const after = state.sliceDoc(range.to, range.to + close.length);
      if (before === mark && after === close) {
        return {
          changes: [
            { from: range.from - mark.length, to: range.from },
            { from: range.to, to: range.to + close.length },
          ],
          range: EditorSelection.range(range.from - mark.length, range.to - mark.length),
        };
      }
      const text = state.sliceDoc(range.from, range.to);
      if (text.length >= mark.length + close.length && text.startsWith(mark) && text.endsWith(close)) {
        return {
          changes: { from: range.from, to: range.to, insert: text.slice(mark.length, text.length - close.length) },
          range: EditorSelection.range(range.from, range.to - mark.length - close.length),
        };
      }
      return {
        changes: [
          { from: range.from, insert: mark },
          { from: range.to, insert: close },
        ],
        range: EditorSelection.range(range.from + mark.length, range.to + mark.length),
      };
    });
    dispatch(state.update(changes, { scrollIntoView: true, userEvent: 'input' }));
    return true;
  };
}

/** The lines the selection touches, each once. */
function selectedLines(state: EditorState) {
  const seen = new Set<number>();
  const lines = [];
  for (const range of state.selection.ranges) {
    for (let at = state.doc.lineAt(range.from).number; at <= state.doc.lineAt(range.to).number; at++) {
      if (seen.has(at)) continue;
      seen.add(at);
      lines.push(state.doc.line(at));
    }
  }
  return lines;
}

/** Marks put at a line's start: a cursor standing there moves past them, onto the text. */
function withCursorAfter(state: EditorState, changes: ChangeSpec[]): Transaction {
  const set = state.changes(changes);
  return state.update({ changes: set, selection: state.selection.map(set, 1), scrollIntoView: true, userEvent: 'input' });
}

const HEADING = /^(#{1,6})\s+/;
const LIST = /^(\s*)([-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )/;

/** `# `, `## `, `### ` on the selected lines; the same level again takes it off. */
export function setHeading(level: number): StateCommand {
  return ({ state, dispatch }) => {
    const lines = selectedLines(state);
    const all = lines.every((line) => HEADING.exec(line.text)?.[1]?.length === level);
    const changes: ChangeSpec[] = lines.map((line) => {
      const current = HEADING.exec(line.text)?.[0] ?? '';
      return { from: line.from, to: line.from + current.length, insert: all ? '' : `${'#'.repeat(level)} ` };
    });
    dispatch(withCursorAfter(state, changes));
    return true;
  };
}

/**
 * A list mark or a quote on the selected lines (`- `, `1. `, `- [ ] `,
 * `> `), replacing another one; when every line has it already, taken off.
 */
export function toggleLinePrefix(prefix: '- ' | '1. ' | '- [ ] ' | '> '): StateCommand {
  return ({ state, dispatch }) => {
    const lines = selectedLines(state).filter((line, _index, all) => all.length === 1 || line.text.trim() !== '');
    const has = (text: string) => {
      const mark = LIST.exec(text)?.[2] ?? '';
      return prefix === '1. ' ? /^\d+[.)] $/.test(mark) : prefix === '- ' ? /^[-*+] $/.test(mark) : prefix === '- [ ] ' ? /^[-*+] \[[ xX]\] $/.test(mark) : mark === '> ';
    };
    const all = lines.every((line) => has(line.text));
    const changes: ChangeSpec[] = lines.map((line, index) => {
      const match = LIST.exec(line.text);
      const indent = match?.[1] ?? /^\s*/.exec(line.text)?.[0] ?? '';
      const current = match?.[2] ?? '';
      const insert = all ? '' : prefix === '1. ' ? `${index + 1}. ` : prefix;
      return { from: line.from + indent.length, to: line.from + indent.length + current.length, insert };
    });
    dispatch(withCursorAfter(state, changes));
    return true;
  };
}

/** `- [ ]` ⇄ `- [x]` on the lines the cursor is on (Ctrl+Enter). */
export const toggleTask: StateCommand = ({ state, dispatch }) => {
  const changes: ChangeSpec[] = [];
  for (const line of selectedLines(state)) {
    const match = /^(\s*[-*+] \[)([ xX])(\])/.exec(line.text);
    if (!match?.[1]) continue;
    const at = line.from + match[1].length;
    changes.push({ from: at, to: at + 1, insert: match[2] === ' ' ? 'x' : ' ' });
  }
  if (changes.length === 0) return false;
  dispatch(state.update({ changes, userEvent: 'input' }));
  return true;
};

/**
 * A block (a callout, a table, a formula) on lines of its own at the cursor,
 * with the cursor at `cursor` inside it (or at its end).
 */
export function insertBlock(text: string, cursor: number = text.length): StateCommand {
  return ({ state, dispatch }) => {
    const { from, to } = state.selection.main;
    const line = state.doc.lineAt(from);
    const lead = line.text.trim() === '' ? (line.from === from ? '' : '\n') : from === line.from ? '' : '\n\n';
    const trail = state.sliceDoc(to, to + 1) === '' || state.sliceDoc(to, to + 1) === '\n' ? '' : '\n';
    const insert = `${lead}${text}${trail}`;
    const tr: Transaction = state.update({
      changes: { from, to, insert },
      selection: { anchor: from + lead.length + cursor },
      scrollIntoView: true,
      userEvent: 'input',
    });
    dispatch(tr);
    return true;
  };
}

/** `[selected](https://)` with the address selected, or `[](https://)` with the cursor in the brackets. */
export const insertWebLink: StateCommand = ({ state, dispatch }) => {
  const { from, to } = state.selection.main;
  const text = state.sliceDoc(from, to);
  const insert = `[${text}](https://)`;
  const selection = text ? EditorSelection.range(from + text.length + 3, from + text.length + 11) : EditorSelection.cursor(from + 1);
  dispatch(state.update({ changes: { from, to, insert }, selection, scrollIntoView: true, userEvent: 'input' }));
  return true;
};

/** `[[` `]]` around the selection (or empty, the cursor inside), for the link menu to open in. */
export const insertWikiBrackets: StateCommand = ({ state, dispatch }) => {
  const { from, to } = state.selection.main;
  const text = state.sliceDoc(from, to);
  dispatch(
    state.update({
      changes: { from, to, insert: `[[${text}]]` },
      selection: EditorSelection.cursor(from + 2 + text.length),
      scrollIntoView: true,
      userEvent: 'input',
    }),
  );
  return true;
};
