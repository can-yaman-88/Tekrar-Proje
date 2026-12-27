import { GUIDE_SETTINGS_ANCHORS } from '@domain/app-guide';
import { SETTINGS_SECTIONS } from '@shared/config';
import { describe, expect, it } from 'vitest';
import { groupOf, SETTINGS_GROUPS } from './groups';

describe('Ayarlar grupları', () => {
  it('beş gruptur', () => {
    expect(SETTINGS_GROUPS.map((group) => group.title)).toEqual([
      'Hesap ve veriler',
      'Dersler ve dönem',
      'Planlama',
      'Görünüm ve bildirimler',
      'Gelişmiş',
    ]);
  });

  it('başka ekranların ve Rehber’in verdiği her kart bağlantısı bir gruba çıkar', () => {
    const anchors = [...Object.values(SETTINGS_SECTIONS), ...Object.values(GUIDE_SETTINGS_ANCHORS), 'google-takvim'];
    expect(anchors.filter((anchor) => groupOf('', `#${anchor}`) === null)).toEqual([]);
    expect(groupOf('', '#yapay-zeka-anahtari')).toBe('gelismis');
    expect(groupOf('', '#bolumler')).toBe('gorunum');
  });

  it('kart bağlantısı adresteki gruptan önce gelir; bilinmeyen grup sorulmamış sayılır', () => {
    expect(groupOf('?grup=hesap', '#kapasite')).toBe('planlama');
    expect(groupOf('?grup=planlama', '')).toBe('planlama');
    expect(groupOf('?grup=baska', '')).toBeNull();
    expect(groupOf('', '')).toBeNull();
  });
});
