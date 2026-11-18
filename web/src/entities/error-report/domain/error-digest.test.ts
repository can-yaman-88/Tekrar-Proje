import { describe, expect, it } from 'vitest';
import { groupOrigin, groupPlace, groupStatus, trendLabel } from './error-digest';

describe('groupStatus', () => {
  it('prefers regression over everything', () => {
    expect(groupStatus({ isRegression: true, isNew: true, resolvedAt: '2026-01-01T00:00:00Z' })).toBe('regression');
  });

  it('marks a fixed group resolved until it comes back', () => {
    expect(groupStatus({ isRegression: false, isNew: false, resolvedAt: '2026-01-01T00:00:00Z' })).toBe('resolved');
  });

  it('marks a first-seen group new', () => {
    expect(groupStatus({ isRegression: false, isNew: true, resolvedAt: null })).toBe('new');
  });

  it('leaves the rest open', () => {
    expect(groupStatus({ isRegression: false, isNew: false, resolvedAt: null })).toBe('open');
  });
});

describe('groupPlace', () => {
  it('reads an edge group as function and code', () => {
    expect(groupPlace({ source: 'edge', kind: 'daily-checkin:rate_limited', location: null })).toBe(
      'daily-checkin · rate_limited',
    );
  });

  it('reads an app group as a breadcrumb', () => {
    expect(groupPlace({ source: 'app', kind: 'server', location: '["tasks","mission"]' })).toBe('tasks › mission');
  });

  it('falls back to the kind when there is no location', () => {
    expect(groupPlace({ source: 'app', kind: 'unknown', location: null })).toBe('unknown');
  });

  it('labels the origin', () => {
    expect(groupOrigin({ source: 'edge' })).toBe('Sunucu');
    expect(groupOrigin({ source: 'app' })).toBe('Uygulama');
  });
});

describe('trendLabel', () => {
  it('reports the direction against the previous period', () => {
    expect(trendLabel(5, 5)).toBe('önceki dönemle aynı');
    expect(trendLabel(3, 0)).toBe('önceki dönemde hiç yoktu');
    expect(trendLabel(7, 4)).toBe('önceki döneme göre 3 fazla');
    expect(trendLabel(2, 6)).toBe('önceki döneme göre 4 az');
  });
});
