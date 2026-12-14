import { DEFAULT_LOG_FILTER } from '@entities/outside-ai';
import { describe, expect, it } from 'vitest';
import { readView } from './useOutsideAssistantPage';

describe('readView', () => {
  it('falls back to the defaults for anything that is not a saved view', () => {
    expect(readView(null)).toEqual({ filter: DEFAULT_LOG_FILTER, sort: 'newest', grouping: 'conversation' });
    expect(readView('today').filter.range).toBe(DEFAULT_LOG_FILTER.range);
  });

  it('keeps known choices and drops unknown or stale ones', () => {
    const view = readView({
      filter: { range: 'today', status: 'failed', client: 'Claude', kind: 'plan', onlyChanges: true, onlyUnread: 'yes', search: 'eski arama' },
      sort: 'longest',
      grouping: 'weekday',
    });
    expect(view.filter).toEqual({
      range: 'today',
      status: 'failed',
      client: 'Claude',
      kind: 'plan',
      onlyChanges: true,
      onlyUnread: false,
      search: '',
    });
    expect(view.sort).toBe('longest');
    expect(view.grouping).toBe('conversation');
  });

  it('ignores an unknown range, status or kind', () => {
    const view = readView({ filter: { range: 'year', status: 'odd', kind: 'magic' } });
    expect(view.filter.range).toBe(DEFAULT_LOG_FILTER.range);
    expect(view.filter.status).toBe(DEFAULT_LOG_FILTER.status);
    expect(view.filter.kind).toBeNull();
  });
});
