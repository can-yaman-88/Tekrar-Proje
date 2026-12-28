import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_MODULE_LABELS } from '@domain/modules';
import { describe, expect, it } from 'vitest';
import { APP_MODULES, hiddenModuleOf, isAppModuleId, isHiddenPath, modulesOfPath } from './modules';
import { paths, projectPath } from './routes';

const idsOf = (pathname: string) => modulesOfPath(pathname).map((module) => module.id);

describe('modulesOfPath', () => {
  it('finds the module of a page and of the pages below it', () => {
    expect(idsOf(paths.notes)).toEqual(['notes']);
    expect(idsOf(paths.cardReview)).toEqual(['cards']);
    expect(idsOf(projectPath('abc'))).toEqual(['mas']);
    expect(idsOf(paths.projectsDay)).toEqual(['mas']);
    expect(idsOf(`${paths.outsideAssistant}?konusma=1`)).toEqual(['outside_assistant']);
  });

  it('counts the knowledge graph as its own part first, then as Notlar', () => {
    expect(idsOf(paths.notesGraph)).toEqual(['note_graph', 'notes']);
  });

  it('leaves the core pages and look-alike paths alone', () => {
    for (const path of [paths.home, paths.settings, paths.assistant, '/cardsx']) expect(idsOf(path)).toEqual([]);
  });
});

describe('isHiddenPath', () => {
  it('hides only what the student chose', () => {
    expect(isHiddenPath(paths.mas, ['mas'])).toBe(true);
    expect(isHiddenPath(paths.cards, ['mas'])).toBe(false);
    expect(isHiddenPath(paths.mas, [])).toBe(false);
  });

  it('keeps Radar, with the school calendar on it, when the side projects go', () => {
    expect(isHiddenPath(paths.radar, ['mas', 'gmail_radar'])).toBe(false);
    expect(isHiddenPath(paths.radar, ['radar'])).toBe(true);
  });

  it('hides the graph with either of its parts, and names the one to turn on', () => {
    expect(hiddenModuleOf(paths.notesGraph, ['note_graph'])?.id).toBe('note_graph');
    expect(hiddenModuleOf(paths.notesGraph, ['notes'])?.id).toBe('notes');
    expect(isHiddenPath(paths.notes, ['note_graph'])).toBe(false);
  });
});

describe('APP_MODULES', () => {
  it('names each module once and knows its own names', () => {
    const ids = APP_MODULES.map((module) => module.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(isAppModuleId('cards')).toBe(true);
    expect(isAppModuleId('settings')).toBe(false);
  });

  it('lists every part the server knows, under the same name', () => {
    expect(Object.fromEntries(APP_MODULES.map((module) => [module.id, module.label]))).toEqual(APP_MODULE_LABELS);
  });

  it('says the same as the database: the names it takes, and what a new account starts without', () => {
    // Vitest runs from web/.
    const list = (migration: string, after: string) =>
      [
        ...(readFileSync(resolve(`../supabase/migrations/${migration}.sql`), 'utf8').split(after)[1] ?? '')
          .split(']::text[]')[0]!
          .matchAll(/'([a-z_]+)'/g),
      ]
        .map((match) => match[1])
        .sort();
    expect(list('20261229090000_modules_on_server', 'hidden_modules <@ array[')).toEqual(APP_MODULES.map((module) => module.id).sort());
    expect(list('20261227090000_advanced_modules_off', 'set default array[')).toEqual(APP_MODULES.filter((module) => module.advanced).map((module) => module.id).sort());
  });
});
