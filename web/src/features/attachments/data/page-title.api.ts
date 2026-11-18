import { cleanTitle, siteName } from '@entities/attachment';

const TIMEOUT_MS = 5000;

/**
 * A name for a link, as a suggestion only.
 *
 * In the browser a page on another site cannot be read (CORS), so its <title>
 * is out of reach; YouTube's oEmbed endpoint is the exception that allows it.
 * Everything else falls back to "Site · Yol" (defaultLinkTitle) when saved.
 */
export async function fetchPageTitle(url: string): Promise<string | null> {
  if (siteName(url) !== 'YouTube') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { title?: unknown };
    const title = typeof body.title === 'string' ? cleanTitle(body.title) : '';
    return title || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
