import { describe, expect, it } from 'vitest';
import { engineerHint } from './useRaceEngineer';
import { predictBook } from './useRecordDebrief';

const open = (body: string) => ({ body, resolvedAt: null });

describe('engineerHint', () => {
  it('somut bir cümle deftere yazılır', () => {
    expect(engineerHint('procedure', 'Verimde sıcaklıkları Kelvin yerine Celsius aldım', 1)).toBe('book');
    expect(engineerHint(null, 'Gauss yüzeyinde açıyı kosinüs yerine sinüs aldım', null)).toBe('book');
  });

  it('genel bir cümle, oturum nedeni ya da yalnız çip not olarak kalır', () => {
    expect(engineerHint('concept', 'integralde zorlandım', 0)).toBe('vague');
    expect(engineerHint('distraction', 'Telefon yüzünden üç kez bölündüm', 0)).toBe('session_cause');
    expect(engineerHint('concept', '', 0)).toBe('chip_only');
    expect(engineerHint('distraction', '', 0)).toBe('session_cause');
    expect(engineerHint(null, ' ', 0)).toBe('empty');
  });

  it('konuda üç açık madde varsa yenisi not olarak kalır', () => {
    expect(engineerHint('procedure', 'Verimde sıcaklıkları Kelvin yerine Celsius aldım', 3)).toBe('topic_full');
  });
});

describe('predictBook', () => {
  const sentence = 'Verimde sıcaklıkları Kelvin yerine Celsius aldım';

  it('sunucunun kuralını ekrandaki açık maddelerle tahmin eder', () => {
    expect(predictBook({ toBook: true, body: sentence }, [])).toBe('added');
    expect(predictBook({ toBook: true, body: `  ${sentence.toLocaleUpperCase('tr')} ` }, [open(sentence)])).toBe('duplicate');
    expect(predictBook({ toBook: true, body: sentence }, [open('a b c'), open('d e f'), open('g h i')])).toBe('topic_full');
    // A resolved entry leaves room.
    expect(predictBook({ toBook: true, body: sentence }, [open('a b c'), open('d e f'), { body: 'g h i', resolvedAt: '2026-10-20T10:00:00Z' }])).toBe(
      'added',
    );
  });

  it('deftere gitmeyen not, not olarak kalır; açık maddeler bilinmiyorsa sunucu karar verir', () => {
    expect(predictBook({ toBook: false, body: sentence }, [])).toBe('note_only');
    expect(predictBook({ toBook: true, body: null }, [])).toBe('note_only');
    expect(predictBook({ toBook: true, body: sentence }, undefined)).toBeNull();
  });
});
