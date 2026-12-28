// What the two Google connections (the Gmail radar and the calendar) have in
// common: where Google may send the student back, and PKCE. No table, no scope:
// each side keeps its own, on its own side of the glass wall.
import { HttpError } from './errors.ts';

/** The page both connections return to; `state` says whose it is (MasLayout forwards the calendar's). */
export const GOOGLE_RETURN_PATH = '/mas';

/**
 * Security R-13: Google may send the student back only to the app's own return
 * page, over https (or a local dev server), on the origin the request itself
 * came from when the browser said it.
 */
export function checkRedirect(redirectUri: string, requestOrigin: string | null): string {
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    throw new HttpError('bad_request', 'Geçersiz dönüş adresi.');
  }
  const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if ((url.protocol !== 'https:' && !local) || url.hash !== '' || url.username !== '' || url.password !== '' || url.search !== '') {
    throw new HttpError('bad_request', 'Geçersiz dönüş adresi.');
  }
  if (url.pathname !== GOOGLE_RETURN_PATH || (requestOrigin !== null && url.origin !== requestOrigin)) {
    throw new HttpError('bad_request', 'Geçersiz dönüş adresi.');
  }
  return redirectUri;
}

/** Why a permission ends every week, said where the student sees it ended (support.google.com/cloud/answer/15549945). */
export const TESTING_HINT =
  'Haftada bir oluyorsa Google projen "Testing" durumunda kalmış: Audience sayfasında "Publish app" ile yayına al.';

/**
 * What "spending" a consent's state writes, in one update matched on the state
 * itself, so two exchanges with the same state cannot both pass. The verifier is
 * NOT cleared here: the update's `select` answers the row as it is afterwards,
 * so a cleared verifier would come back null and Google would refuse the code
 * (that is how Gmail's connection was broken until 2026-12-28). Left behind it is
 * worth nothing: its state is gone, and the next consent writes over it.
 */
export const SPENT_STATE = { oauth_state_hash: null, oauth_state_expires_at: null } as const;

const base64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** PKCE (RFC 7636): a secret kept on the server and its S256 challenge for the consent screen. */
export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: base64Url(digest) };
}
