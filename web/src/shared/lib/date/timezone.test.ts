import { describe, expect, it } from 'vitest';
import { deviceTimezone, todayInZone, zoneOffsetLabel } from './timezone';

describe('saat dilimi yardımcıları', () => {
  it('tarayıcının saat dilimini IANA adıyla verir', () => {
    const zone = deviceTimezone();
    expect(zone).not.toBeNull();
    expect(zone).toMatch(/^[A-Za-z]/);
  });

  it('bugünü profilin saat dilimine göre hesaplar', () => {
    // 22:30 UTC: İstanbul'da ertesi gün başlamıştır, New York'ta hâlâ aynı gün.
    const instant = new Date(Date.UTC(2026, 9, 14, 22, 30));
    expect(todayInZone('Europe/Istanbul', instant)).toBe('2026-10-15');
    expect(todayInZone('America/New_York', instant)).toBe('2026-10-14');
    expect(todayInZone('UTC', instant)).toBe('2026-10-14');
  });

  it('bilinmeyen saat dilimi için null döner', () => {
    expect(todayInZone('Mars/Olympus_Mons')).toBeNull();
    expect(zoneOffsetLabel('Mars/Olympus_Mons')).toBeNull();
  });

  it('UTC farkını kısa biçimde yazar', () => {
    expect(zoneOffsetLabel('Europe/Istanbul', new Date(Date.UTC(2026, 9, 15)))).toBe('GMT+3');
  });
});
