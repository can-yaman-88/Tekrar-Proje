import { describe, expect, it } from 'vitest';
import { isVagueMistake, mistakeChip, mistakeLabel, normalizeCorrection, normalizeMistake } from './topic-mistake';

describe('hata defteri maddesi', () => {
  it('yazılanı temizler, boş ya da tek harfi reddeder', () => {
    expect(normalizeMistake('  birim   çevirirken  paydayı ters alıyorum ', ' Birim çevirme ')).toEqual({
      body: 'birim çevirirken paydayı ters alıyorum',
      concept: 'Birim çevirme',
    });
    expect(normalizeMistake(' x ')).toBeNull();
    expect(normalizeMistake('mol hesabı', 'a')).toEqual({ body: 'mol hesabı', concept: null });
    expect(normalizeMistake('a'.repeat(400))?.body.length).toBe(300);
  });

  it('etiket cümlede zaten geçiyorsa ayrıca gösterilmez', () => {
    const inside = { concept: 'Mol', body: 'Mol hesaplarında takıldım' };
    const extra = { concept: 'Birimler', body: 'paydayı ters alıyorum' };
    expect(mistakeChip(inside)).toBeNull();
    expect(mistakeChip(extra)).toBe('Birimler');
    expect(mistakeLabel(extra)).toBe('Birimler — paydayı ters alıyorum');
  });

  it('doğrusu satırlarını korur, boşlukları toparlar, boşsa yoktur', () => {
    expect(normalizeCorrection('  u, LIATE   sırasında \n   önce gelen:  $\\ln x$  ')).toBe('u, LIATE sırasında\nönce gelen: $\\ln x$');
    expect(normalizeCorrection('a\n\n\n\nb')).toBe('a\n\nb');
    expect(normalizeCorrection('   ')).toBeNull();
    expect(normalizeCorrection('x'.repeat(700))?.length).toBe(600);
  });

  it('neyi yanlış yaptığını söylemeyen değerlendirme maddesi belirsizdir', () => {
    const checkin = (body: string, concept: string | null = null, correction: string | null = null) => ({ body, concept, correction, fromCheckin: true });
    expect(isVagueMistake(checkin('integral kısmında zorlandım', 'İntegral'))).toBe(true);
    expect(isVagueMistake(checkin('İntegral', 'İntegral'))).toBe(true);
    expect(isVagueMistake(checkin('Carnot seti: takıldım'))).toBe(true);
    expect(isVagueMistake(checkin('Kafes sistemi: anlamadan ilerledim'))).toBe(true);
    expect(isVagueMistake(checkin('Kafes sistemi: isabet 4/10'))).toBe(true);
    expect(isVagueMistake(checkin('Ek çalışma: isabet 6/15'))).toBe(true);
    expect(isVagueMistake(checkin('türev sorularında takıldım'))).toBe(true);
    // Concrete: says what went wrong.
    expect(isVagueMistake(checkin('molde hesaplamalarda takıldım, birim çevirirken paydayı ters aldım', 'Mol'))).toBe(false);
    expect(isVagueMistake(checkin("kısmi integralde u'yu yanlış seçtim"))).toBe(false);
    expect(isVagueMistake(checkin('sınırları değiştirmeyi unuttum'))).toBe(false);
    // With its correction written, or written by the student, it is theirs.
    expect(isVagueMistake(checkin('integral kısmında zorlandım', null, 'Önce u seçimini çalış'))).toBe(false);
    expect(isVagueMistake({ body: 'integral kısmında zorlandım', concept: null, correction: null, fromCheckin: false })).toBe(false);
  });
});
