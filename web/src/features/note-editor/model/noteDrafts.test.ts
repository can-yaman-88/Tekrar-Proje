import { afterEach, describe, expect, it } from 'vitest';
import { clearNoteDrafts, readNoteDraft } from './useNoteAutosave';

describe('clearNoteDrafts (güvenlik R-22)', () => {
  afterEach(() => window.localStorage.clear());

  it('çıkışta kaydedilmemiş not taslaklarını siler, başka ayarlara dokunmaz', () => {
    const draft = { title: 'Ders', body: 'yarım kalan', base: '2026-12-15T10:00:00Z', at: 1 };
    window.localStorage.setItem('tekrar.note-draft.n1', JSON.stringify(draft));
    window.localStorage.setItem('tekrar.note-draft.n2', JSON.stringify(draft));
    window.localStorage.setItem('tekrar.theme', JSON.stringify('dark'));
    expect(readNoteDraft('n1')).not.toBeNull();

    clearNoteDrafts();

    expect(readNoteDraft('n1')).toBeNull();
    expect(readNoteDraft('n2')).toBeNull();
    expect(window.localStorage.getItem('tekrar.theme')).toBe('"dark"');
  });
});
