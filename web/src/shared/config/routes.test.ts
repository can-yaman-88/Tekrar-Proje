import { describe, expect, it } from 'vitest';
import { assistantAskPath, guidePath, settingsPath } from './routes';

describe('assistantAskPath', () => {
  it('puts the question, its chips and its toggle in the address', () => {
    expect(assistantAskPath('Bunu açıkla', { kind: 'topic', id: 'k1' }, { needs: 'web', send: true })).toBe(
      '/assistant?ask=Bunu+a%C3%A7%C4%B1kla&ref=topic%3Ak1&needs=web&send=1',
    );
  });
});

describe('guidePath', () => {
  it('opens Rehber with an empty box', () => {
    expect(guidePath()).toBe('/assistant?ask=&intent=guide');
  });

  it('sends the "?" question at once', () => {
    expect(guidePath('Bu sayfa ne işe yarıyor?', { send: true })).toBe(
      '/assistant?ask=Bu+sayfa+ne+i%C5%9Fe+yar%C4%B1yor%3F&send=1&intent=guide',
    );
  });
});

describe('settingsPath', () => {
  it('opens Ayarlar on a card', () => {
    expect(settingsPath('outsideAi')).toBe('/settings#dis-yapay-zeka');
  });
});
