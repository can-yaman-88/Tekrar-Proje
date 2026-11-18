import { describe, expect, it } from 'vitest';
import { seenLabel, setupGuides, taggedRefs } from './outside-ai';

describe('taggedRefs', () => {
  it('numbers each kind from 1, as the composer tags a question', () => {
    expect(
      taggedRefs([
        { kind: 'topic', id: '11111111-1111-4111-8111-111111111111' },
        { kind: 'mistake', id: '22222222-2222-4222-8222-222222222222' },
        { kind: 'topic', id: '33333333-3333-4333-8333-333333333333' },
        { kind: 'topic', id: '11111111-1111-4111-8111-111111111111' },
      ]).map((ref) => ref.tag),
    ).toEqual(['K1', 'H1', 'K2']);
  });
});

describe('seenLabel', () => {
  const now = Date.parse('2026-11-03T12:00:00Z');
  it('says how long ago, roughly', () => {
    expect(seenLabel('2026-11-03T11:59:30Z', now)).toBe('az önce');
    expect(seenLabel('2026-11-03T11:48:00Z', now)).toBe('12 dk önce');
    expect(seenLabel('2026-11-03T09:00:00Z', now)).toBe('3 sa önce');
    expect(seenLabel('2026-11-01T12:00:00Z', now)).toBe('2 gün önce');
  });
});

describe('setupGuides', () => {
  it('puts the server address into every guide', () => {
    for (const guide of setupGuides('https://x.supabase.co/functions/v1/mcp-server')) {
      expect(guide.snippet ?? '').toContain('https://x.supabase.co/functions/v1/mcp-server');
    }
  });
});
