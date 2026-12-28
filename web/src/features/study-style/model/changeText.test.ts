import { describe, expect, it } from 'vitest';
import { changeText } from './changeText';

describe('düzen değişince söylenen', () => {
  it('biten konuların bitmiş kaldığını ve yeni bitmiş sayılanları sayar', () => {
    expect(changeText('Tek oturum', { kept: 0, started: 0 }, true)).toBe('Çalışma düzenin artık “Tek oturum”.');
    expect(changeText('Tek oturum', { kept: 4, started: 2 }, true)).toBe(
      'Çalışma düzenin artık “Tek oturum”. Bitirdiğin 4 konu bitmiş kaldı. 2 konu bu düzende bitmiş sayılıyor, ilk tekrarları önümüzdeki günlere yayıldı.',
    );
  });

  it('Aralıklı tekrar kapalıyken tekrardan söz etmez', () => {
    expect(changeText('Tek oturum', { kept: 0, started: 2 }, false)).not.toContain('tekrar');
  });
});
