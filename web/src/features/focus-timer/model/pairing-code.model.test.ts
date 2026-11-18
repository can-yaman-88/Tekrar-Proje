import { describe, expect, it } from 'vitest';
import { displayCode, deviceThatUsed, type OpenCode } from './pairing-code.model';

describe('displayCode', () => {
  it('splits an 8-char code into two halves', () => {
    expect(displayCode('PXA0PK8S')).toBe('PXA0-PK8S');
  });
});

describe('deviceThatUsed', () => {
  const devices = [
    { id: 'a', label: 'Eski', linkedAt: '2026-01-01T00:00:00Z', lastUsedAt: null },
    { id: 'b', label: 'Yeni', linkedAt: '2026-01-02T00:00:00Z', lastUsedAt: null },
  ];

  it('returns undefined without an open code', () => {
    expect(deviceThatUsed(devices, null)).toBeUndefined();
  });

  it('finds the pairing that was not there when the code was issued', () => {
    const open: OpenCode = { code: { code: 'PXA0PK8S', expiresAt: '2026-01-02T00:10:00Z' }, known: new Set(['a']) };
    expect(deviceThatUsed(devices, open)?.id).toBe('b');
  });

  it('returns undefined when every pairing predates the code', () => {
    const open: OpenCode = {
      code: { code: 'PXA0PK8S', expiresAt: '2026-01-02T00:10:00Z' },
      known: new Set(['a', 'b']),
    };
    expect(deviceThatUsed(devices, open)).toBeUndefined();
  });
});
