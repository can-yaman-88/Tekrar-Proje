// A web page as the model reads it: its title and its readable text.
//
// No DOM here, and none needed: the page is cut down to its article (or its
// main part, or its body), everything that is not prose goes — scripts,
// styles, menus, footers, forms — block elements become line breaks, and
// entities are decoded. What is left is text, collapsed and capped.

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  bull: '•',
  middot: '·',
  deg: '°',
  times: '×',
  divide: '÷',
  plusmn: '±',
  le: '≤',
  ge: '≥',
  ne: '≠',
  asymp: '≈',
  infin: '∞',
  minus: '−',
  sup2: '²',
  sup3: '³',
  frac12: '½',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  ccedil: 'ç',
  Ccedil: 'Ç',
  ouml: 'ö',
  Ouml: 'Ö',
  uuml: 'ü',
  Uuml: 'Ü',
  iuml: 'ï',
  eacute: 'é',
  egrave: 'è',
  aacute: 'á',
  agrave: 'à',
  acirc: 'â',
  icirc: 'î',
  ucirc: 'û',
  szlig: 'ß',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  Delta: 'Δ',
  epsilon: 'ε',
  theta: 'θ',
  lambda: 'λ',
  mu: 'μ',
  pi: 'π',
  rho: 'ρ',
  sigma: 'σ',
  Sigma: 'Σ',
  tau: 'τ',
  phi: 'φ',
  omega: 'ω',
  Omega: 'Ω',
  rarr: '→',
  larr: '←',
  harr: '↔',
  rArr: '⇒',
  hArr: '⇔',
  part: '∂',
  nabla: '∇',
  int: '∫',
  sum: '∑',
  radic: '√',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole;
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[name] ?? whole;
  });
}

/** Removes elements with everything inside them. Nested elements of the same name may leave a little behind. */
function dropElements(html: string, names: readonly string[]): string {
  let out = html;
  for (const name of names) {
    out = out.replace(new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?</${name}\\s*>`, 'gi'), ' ');
    out = out.replace(new RegExp(`<${name}\\b[^>]*/?>`, 'gi'), ' ');
  }
  return out;
}

function innerOf(html: string, name: string): string | null {
  const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*)</${name}\\s*>`, 'i').exec(html);
  return match ? match[1]! : null;
}

function metaContent(html: string, key: string): string | null {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!new RegExp(`(?:property|name)\\s*=\\s*["']${key}["']`, 'i').test(tag)) continue;
    const content = /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(tag);
    if (content) return decodeEntities(content[1] ?? content[2] ?? '').trim() || null;
  }
  return null;
}

/** Collapses whitespace inside lines and blank lines between them. */
export function tidyText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((row) => row.replace(/[ \t\f\v ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function toText(fragment: string): string {
  const withBreaks = fragment
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<h([1-6])\b[^>]*>/gi, '\n\n')
    .replace(/<\/(p|div|section|article|h[1-6]|li|ul|ol|tr|table|blockquote|pre|figure|dd|dt)\s*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  return tidyText(decodeEntities(withBreaks))
    .replace(/\[(\d{1,3}|düzenle|edit|kaynak belirtilmeli|citation needed)\]/gi, '')
    .replace(/ +([.,;:!?])/g, '$1');
}

export interface ExtractedPage {
  title: string | null;
  text: string;
}

const NOISE = ['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'canvas', 'head', 'object', 'video', 'audio'];
const CHROME = ['nav', 'header', 'footer', 'aside', 'form', 'button', 'select', 'menu', 'dialog'];

export function htmlToText(html: string, maxChars: number): ExtractedPage {
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const title =
    metaContent(html, 'og:title') ??
    (titleTag ? tidyText(decodeEntities(titleTag[1]!.replace(/<[^>]+>/g, ' '))) || null : null);

  const cleaned = dropElements(html.replace(/<!--[\s\S]*?-->/g, ' '), NOISE);
  // The article if there is a real one, else the main part, else the body.
  const candidates = [innerOf(cleaned, 'article'), innerOf(cleaned, 'main'), innerOf(cleaned, 'body'), cleaned];
  let text = '';
  for (const candidate of candidates) {
    if (candidate === null) continue;
    text = toText(dropElements(candidate, CHROME));
    if (text.length >= 400) break;
  }
  if (text.length < 400) {
    const description = metaContent(html, 'og:description') ?? metaContent(html, 'description');
    if (description && !text.includes(description)) text = tidyText(`${description}\n\n${text}`);
  }
  return { title: title?.slice(0, 300) ?? null, text: text.slice(0, maxChars) };
}

/** The charset a page declares, in its header or its own meta tag. */
export function declaredCharset(contentType: string | null, head: Uint8Array): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const ascii = new TextDecoder('latin1').decode(head.subarray(0, 4096));
  const fromMeta = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(ascii)?.[1];
  return (fromMeta ?? 'utf-8').toLowerCase();
}

export function decodeBytes(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}
