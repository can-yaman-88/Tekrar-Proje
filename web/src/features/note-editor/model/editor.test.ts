import { EditorSelection, EditorState, type StateCommand } from '@codemirror/state';
import type { LinkTarget } from '@entities/note';
import { describe, expect, it } from 'vitest';
import { insertBlock, setHeading, toggleLinePrefix, toggleTask, toggleWrap } from './commands';
import { rankTargets } from './completions';
import { matchSlash } from './slash';

/** Runs a command on `doc` with the selection between the two `|` marks (or at the one). */
function run(command: StateCommand, marked: string): string {
  const from = marked.indexOf('|');
  const to = marked.indexOf('|', from + 1);
  const doc = marked.replace(/\|/g, '');
  let state = EditorState.create({ doc, selection: to < 0 ? EditorSelection.cursor(from) : EditorSelection.range(from, to - 1) });
  command({ state, dispatch: (transaction) => (state = transaction.state) });
  const { from: start, to: end } = state.selection.main;
  const text = state.doc.toString();
  return start === end ? `${text.slice(0, start)}|${text.slice(start)}` : `${text.slice(0, start)}|${text.slice(start, end)}|${text.slice(end)}`;
}

describe('formatting commands', () => {
  it('wraps the selection, and takes the marks off again', () => {
    expect(run(toggleWrap('**'), 'a |kalın| b')).toBe('a **|kalın|** b');
    expect(run(toggleWrap('**'), 'a **|kalın|** b')).toBe('a |kalın| b');
    expect(run(toggleWrap('**'), 'a |**kalın**| b')).toBe('a |kalın| b');
    expect(run(toggleWrap('$'), 'x |')).toBe('x $|$');
    expect(run(toggleWrap('$\\ce{', '}$'), '|H2O|')).toBe('$\\ce{|H2O|}$');
  });

  it('sets a heading level, replaces another, and the same level again takes it off', () => {
    expect(run(setHeading(2), 'Ba|şlık')).toBe('## Ba|şlık');
    expect(run(setHeading(2), '# Ba|şlık')).toBe('## Ba|şlık');
    expect(run(setHeading(2), '## Ba|şlık')).toBe('Ba|şlık');
  });

  it('puts list marks on the selected lines, numbering them, and takes them off', () => {
    expect(run(toggleLinePrefix('- '), '|bir\niki|')).toBe('- |bir\n- iki|');
    expect(run(toggleLinePrefix('1. '), '- |bir\n- iki|')).toBe('1. |bir\n2. iki|');
    expect(run(toggleLinePrefix('- '), '- |bir\n- iki|')).toBe('|bir\niki|');
    expect(run(toggleLinePrefix('- [ ] '), '  |iş')).toBe('  - [ ] |iş');
  });

  it('ticks and unticks a task', () => {
    expect(run(toggleTask, '- [ ] i|ş')).toBe('- [x] i|ş');
    expect(run(toggleTask, '- [x] i|ş')).toBe('- [ ] i|ş');
    expect(run(toggleTask, 'düz| metin')).toBe('düz| metin');
  });

  it('puts a block on lines of its own', () => {
    expect(run(insertBlock('$$\n\n$$', 3), 'metin|')).toBe('metin\n\n$$\n|\n$$');
    expect(run(insertBlock('$$\n\n$$', 3), '|')).toBe('$$\n|\n$$');
  });
});

describe('the menus', () => {
  it('"/" finds commands by Turkish and English words, the label first', () => {
    expect(matchSlash('form')[0]?.id).toBe('math-block');
    expect(matchSlash('baslik 2')[0]?.id).toBe('h2');
    expect(matchSlash('toggle').map((command) => command.id)).toContain('toggle');
    expect(matchSlash('tablo')[0]?.id).toBe('table');
    expect(matchSlash('xyzq')).toEqual([]);
  });

  it('"[[" ranks notes first, a name starting with the words above one holding them', () => {
    const target = (kind: LinkTarget['kind'], label: string, detail = ''): LinkTarget => ({ kind, id: label, label, detail, insert: label });
    const ranked = rankTargets(
      [target('topic', 'Carnot çevrimi', 'Termo'), target('note', 'Isı ve Carnot'), target('note', 'Carnot verimi'), target('task', 'Ödev', 'Termo › Carnot çevrimi')],
      'carnot',
    );
    expect(ranked.map((one) => one.label)).toEqual(['Carnot verimi', 'Isı ve Carnot', 'Carnot çevrimi', 'Ödev']);
    expect(rankTargets([target('note', 'a'), target('note', 'b'), target('note', 'c')], '', 2)).toHaveLength(2);
  });
});
