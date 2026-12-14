import { describe, expect, it } from 'vitest';
import { cleanFeedback, feedbackPage, FEEDBACK_MAX } from './feedback';

describe('feedbackPage', () => {
  it('keeps only the path', () => {
    expect(feedbackPage('/notlar?id=5#x')).toBe('/notlar');
    expect(feedbackPage('')).toBe('/');
  });

  it('keeps it short', () => {
    expect(feedbackPage(`/${'a'.repeat(300)}`)).toHaveLength(200);
  });
});

describe('cleanFeedback', () => {
  it('refuses an empty or tiny note', () => {
    expect(cleanFeedback('   ')).toBeNull();
    expect(cleanFeedback(' a ')).toBeNull();
  });

  it('trims and caps the note', () => {
    expect(cleanFeedback('  Kaydet çalışmıyor  ')).toBe('Kaydet çalışmıyor');
    expect(cleanFeedback('x'.repeat(FEEDBACK_MAX + 50))).toHaveLength(FEEDBACK_MAX);
  });
});
