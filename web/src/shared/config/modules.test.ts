import { describe, expect, it } from 'vitest';
import { APP_MODULES, isAppModuleId, isHiddenPath, moduleOfPath } from './modules';
import { paths, projectPath } from './routes';

describe('moduleOfPath', () => {
  it('finds the module of a page and of the pages below it', () => {
    expect(moduleOfPath(paths.notes)?.id).toBe('notes');
    expect(moduleOfPath(paths.notesGraph)?.id).toBe('notes');
    expect(moduleOfPath(paths.cardReview)?.id).toBe('cards');
    expect(moduleOfPath(projectPath('abc'))?.id).toBe('mas');
    expect(moduleOfPath(paths.projectsDay)?.id).toBe('mas');
    expect(moduleOfPath(`${paths.outsideAssistant}?konusma=1`)?.id).toBe('outside_assistant');
  });

  it('leaves the core pages and look-alike paths alone', () => {
    expect(moduleOfPath(paths.home)).toBeNull();
    expect(moduleOfPath(paths.settings)).toBeNull();
    expect(moduleOfPath(paths.assistant)).toBeNull();
    expect(moduleOfPath('/cardsx')).toBeNull();
  });
});

describe('isHiddenPath', () => {
  it('hides only what the student chose', () => {
    expect(isHiddenPath(paths.radar, ['mas'])).toBe(true);
    expect(isHiddenPath(paths.cards, ['mas'])).toBe(false);
    expect(isHiddenPath(paths.radar, [])).toBe(false);
  });
});

describe('APP_MODULES', () => {
  it('names each module once and knows its own names', () => {
    const ids = APP_MODULES.map((module) => module.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(isAppModuleId('cards')).toBe(true);
    expect(isAppModuleId('settings')).toBe(false);
  });
});
