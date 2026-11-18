import { describe, expect, it } from 'vitest';
import { syncMessage, wantsAutoSync } from './useLmsInbox';

const base = { scanned: 12, added: 0, updated: 0, files: 0, deferred: 0, modelFailed: false, matchedCourses: 3, notes: [] };

describe('wantsAutoSync', () => {
  const now = Date.parse('2026-11-03T12:00:00Z');
  it('runs only for a connected radar not looked at for six hours', () => {
    expect(wantsAutoSync(null, now)).toBe(false);
    expect(wantsAutoSync({ connectedAt: null, lastSyncAt: null }, now)).toBe(false);
    expect(wantsAutoSync({ connectedAt: '2026-11-01T00:00:00Z', lastSyncAt: null }, now)).toBe(true);
    expect(wantsAutoSync({ connectedAt: '2026-11-01T00:00:00Z', lastSyncAt: '2026-11-03T09:00:00Z' }, now)).toBe(false);
    expect(wantsAutoSync({ connectedAt: '2026-11-01T00:00:00Z', lastSyncAt: '2026-11-03T05:00:00Z' }, now)).toBe(true);
  });
});

describe('syncMessage', () => {
  it('says what came in, and when nothing did', () => {
    expect(syncMessage({ ...base, added: 2, updated: 1, files: 1 })).toEqual({
      text: "Okuldan 2 yeni, 1 güncellenmiş güncelleme. 1 dosya Dosyalar'a indi.",
      tone: 'success',
    });
    expect(syncMessage(base)).toEqual({ text: 'Yeni bir şey yok: 12 kayıt tarandı.', tone: 'info' });
    expect(syncMessage({ ...base, matchedCourses: 0 }).text).toContain('eşleştir');
  });

  it('passes on the first two notes: what still waits and what was skipped', () => {
    const text = syncMessage({ ...base, added: 15, deferred: 4, notes: ['Sırada 4 kayıt daha var.', 'Eşleştirilmemiş derslerde 2 yaklaşan kayıt atlandı.', 'Üçüncü.'] }).text;
    expect(text).toBe('Okuldan 15 yeni güncelleme. Sırada 4 kayıt daha var. Eşleştirilmemiş derslerde 2 yaklaşan kayıt atlandı.');
  });
});
