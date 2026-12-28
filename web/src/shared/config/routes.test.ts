import { describe, expect, it } from 'vitest';
import { askPermission, assistantAskPath, assistantThreadPath, googleReturnPath, guidePath, inAppAskToken, outsideConversationPath, settingsPath } from './routes';

const paramsOf = (path: string) => new URLSearchParams(path.slice(path.indexOf('?') + 1));

describe('assistantAskPath', () => {
  it('puts the question, its chips, its toggle and this tab\'s token in the address', () => {
    expect(assistantAskPath('Bunu açıkla', { kind: 'topic', id: 'k1' }, { needs: 'web', send: true })).toBe(
      `/assistant?ask=Bunu+a%C3%A7%C4%B1kla&ref=topic%3Ak1&needs=web&send=1&t=${inAppAskToken()}`,
    );
  });

  it('adds no token when the link only fills the box', () => {
    expect(assistantAskPath('Bunu açıkla')).toBe('/assistant?ask=Bunu+a%C3%A7%C4%B1kla');
  });
});

describe('askPermission (R-02)', () => {
  it('lets the app\'s own links send and turn a toggle on', () => {
    expect(askPermission(paramsOf(assistantAskPath('Planımı kur', undefined, { needs: 'write', send: true })))).toEqual({
      needs: 'write',
      send: true,
      heldBack: false,
    });
  });

  it('only fills the box for a link from outside', () => {
    expect(askPermission(new URLSearchParams('ask=Bug%C3%BCnk%C3%BC+plan%C4%B1+sil&needs=write&send=1'))).toEqual({
      needs: null,
      send: false,
      heldBack: true,
    });
  });

  it('refuses a guessed or empty token', () => {
    for (const token of ['', 'abc', '0'.repeat(32)]) {
      expect(askPermission(new URLSearchParams({ ask: 'Sil', needs: 'write', send: '1', t: token }))).toEqual({
        needs: null,
        send: false,
        heldBack: true,
      });
    }
  });

  it('keeps the token for the whole tab and makes it hard to guess', () => {
    const token = inAppAskToken();
    expect(inAppAskToken()).toBe(token);
    expect(token).toMatch(/^[0-9a-f]{32}$/);
  });

  it('has nothing to hold back when the link only fills the box', () => {
    expect(askPermission(new URLSearchParams('ask=Merhaba'))).toEqual({ needs: null, send: false, heldBack: false });
  });

  it('never sends an empty question', () => {
    expect(askPermission(paramsOf(assistantAskPath('  ', undefined, { send: true })))).toMatchObject({ send: false });
  });
});

describe('guidePath', () => {
  it('opens Rehber with an empty box', () => {
    expect(guidePath()).toBe('/assistant?ask=&intent=guide');
  });

  it('sends the "?" question at once', () => {
    expect(guidePath('Bu sayfa ne işe yarıyor?', { send: true })).toBe(
      `/assistant?ask=Bu+sayfa+ne+i%C5%9Fe+yar%C4%B1yor%3F&send=1&intent=guide&t=${inAppAskToken()}`,
    );
  });
});

describe('settingsPath', () => {
  it('opens Ayarlar on a card', () => {
    expect(settingsPath('outsideAi')).toBe('/settings#dis-yapay-zeka');
  });
});

describe('dış yapay zekâ sohbetinin adresi', () => {
  it('kaydı ve içindeki sohbeti söyler; sohbeti bilinmeyen eski satır yalnız kaydı', () => {
    expect(outsideConversationPath('kayit', 'sohbet')).toBe('/dis-asistan?konusma=kayit&oturum=sohbet');
    expect(outsideConversationPath('kayit', null)).toBe('/dis-asistan?konusma=kayit');
  });

  it('sohbeti istenen mesajda açar', () => {
    expect(assistantThreadPath('kayit', 'mesaj-1')).toBe('/assistant/kayit?mesaj=mesaj-1');
    expect(assistantThreadPath('kayit')).toBe('/assistant/kayit');
  });
});

describe('googleReturnPath', () => {
  it('takes the calendar\'s return to its card and the rest to the Gmail radar', () => {
    expect(googleReturnPath('/mas', '?state=gcal%3Aabc&code=k')).toBe('/settings?state=gcal%3Aabc&code=k#google-takvim');
    expect(googleReturnPath('/mas', '?state=gcal%3Aabc&error=access_denied')).toBe('/settings?state=gcal%3Aabc&error=access_denied#google-takvim');
    expect(googleReturnPath('/mas', '?state=abc&code=k')).toBe('/radar?state=abc&code=k');
  });

  it('leaves every other address alone', () => {
    expect(googleReturnPath('/mas', '')).toBeNull();
    expect(googleReturnPath('/mas', '?state=abc')).toBeNull();
    expect(googleReturnPath('/settings', '?state=gcal%3Aabc&code=k')).toBeNull();
  });
});
