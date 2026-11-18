import { describe, expect, it } from 'vitest';
import { cleanProperties, confidenceOf, noteDateOf, propertyRows, propertyText, statusOf } from './properties';

describe('note properties', () => {
  it('a kind offers its own first, then whatever the note holds', () => {
    const rows = propertyRows({ kind: 'concept', properties: { status: 'devam', 'Hoca': 'Ayşe', sayfa: 12, bitti: true, gun: '2026-11-03' } });
    expect(rows.map((row) => `${row.def.key}:${row.def.type}`)).toEqual(['confidence:rating', 'status:status', 'Hoca:text', 'sayfa:number', 'bitti:checkbox', 'gun:date']);
  });

  it('empty values go, text is cut', () => {
    expect(cleanProperties({ status: 'tamam', boş: '', yok: null, hiç: undefined, '  çok   boşluk ': 'x'.repeat(600) })).toEqual({ status: 'tamam', 'çok boşluk': 'x'.repeat(500) });
  });

  it('reads status, confidence and the calendar day', () => {
    expect(statusOf({ properties: { status: 'tekrar' } })).toBe('tekrar');
    expect(statusOf({ properties: { status: 'başka' } })).toBeNull();
    expect(confidenceOf({ properties: { confidence: 4 } })).toBe(4);
    expect(noteDateOf({ properties: { tarih: '2026-11-09' }, dailyDate: null, createdAt: '2026-10-01T10:00:00Z' })).toBe('2026-11-09');
    expect(noteDateOf({ properties: {}, dailyDate: '2026-10-30', createdAt: '2026-10-01T10:00:00Z' })).toBe('2026-10-30');
    expect(propertyText({ key: 'confidence', label: 'Güven', type: 'rating' }, 3)).toBe('★★★☆☆');
  });
});
