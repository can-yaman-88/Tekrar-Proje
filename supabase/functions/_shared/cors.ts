// Which websites a browser may let talk to Tekrar's functions (security R-21).
//
// Only browsers ask: the phone app, the Focus Timer, outside AIs (Claude,
// ChatGPT… call from their own servers or a desktop app), the note worker,
// tekrar-sync and the database's cron send no Origin, or do not care about
// the answer. Nothing is refused here on its Origin, so none of them can lose
// its connection to this list. What it stops is another website's page
// reading Tekrar with a student's browser.
//
// The list is TEKRAR_WEB_URL (the web app's own address) and
// TEKRAR_ALLOWED_ORIGINS (more of them, separated by commas), plus a page on
// the developer's own machine. A deployment that names neither answers every
// site, as before: a self-hoster who never set the address is not cut off.

export interface OriginSettings {
  webUrl: string | undefined;
  /** Comma separated addresses beside the web app's own. */
  more: string | undefined;
}

/** The web apps of the AIs Tekrar names. They call from their servers today; this is for the day one calls from its page. */
export const OUTSIDE_AI_ORIGINS: readonly string[] = [
  'https://claude.ai',
  'https://claude.com',
  'https://chatgpt.com',
  'https://chat.openai.com',
  'https://gemini.google.com',
  'https://aistudio.google.com',
];

/** "https://tekrar.example/giris" → "https://tekrar.example"; null when it is no web address. */
function originOf(address: string): string | null {
  try {
    const url = new URL(address.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

const isOwnMachine = (origin: string): boolean => /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);

/**
 * The Access-Control-Allow-Origin a caller gets: '*' when the deployment
 * names no site, the caller's own address when it is on the list, null for
 * any other site (its browser then keeps the answer from the page).
 */
export function allowedOrigin(origin: string | null, settings: OriginSettings, also: readonly string[] = []): string | null {
  const named = [settings.webUrl ?? '', ...(settings.more ?? '').split(',')].map(originOf).filter((site) => site !== null);
  if (named.length === 0) return '*';
  if (!origin) return null;
  return named.includes(origin) || also.includes(origin) || isOwnMachine(origin) ? origin : null;
}

/** Read apart from getEnv(): a preflight is answered even while another setting is wrong. */
const settingsNow = (): OriginSettings => ({
  webUrl: Deno.env.get('TEKRAR_WEB_URL'),
  more: Deno.env.get('TEKRAR_ALLOWED_ORIGINS'),
});

/** The response with the CORS headers this caller gets; `headers` are the function's own (allowed methods, headers…). */
export function withCors(
  req: Request,
  response: Response,
  headers: Record<string, string>,
  also: readonly string[] = [],
): Response {
  const origin = allowedOrigin(req.headers.get('origin'), settingsNow(), also);
  if (origin !== '*') response.headers.append('Vary', 'Origin');
  if (origin === null) return response;
  response.headers.set('Access-Control-Allow-Origin', origin);
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}
