import { describe, expect, it } from 'vitest';
import { disconnectedText } from './useGoogleCalendar';

describe('disconnectedText', () => {
  it('never claims the permission at Google is gone when it is not', () => {
    expect(disconnectedText('removed')).toContain('izin de kaldırıldı');
    expect(disconnectedText('kept_for_gmail')).toContain('izin duruyor');
    expect(disconnectedText('unknown')).toContain('kaldırılamadı');
    // An older server says nothing about it.
    expect(disconnectedText(undefined)).toBe('Google Takvim bağlantısı kesildi.');
  });
});
