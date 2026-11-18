import { parseWikiLinks, type WikiLink } from '@domain/note-links';
import { type LinkWorld, type ResolvedLink, resolveLink } from './world';

export interface Outgoing {
  link: WikiLink;
  resolved: ResolvedLink;
  /** How many times the text links it. */
  count: number;
}

/** What a note's text links to, each target once, in the order it first comes: notes, notes to write, rows. */
export function outgoingOf(body: string, world: LinkWorld): Outgoing[] {
  const seen = new Map<string, Outgoing>();
  for (const link of parseWikiLinks(body)) {
    if (link.kind === 'heading') continue;
    const id = `${link.kind}:${link.key ?? link.target}`;
    const known = seen.get(id);
    if (known) {
      known.count += 1;
      continue;
    }
    seen.set(id, { link, resolved: resolveLink(world, link), count: 1 });
  }
  return [...seen.values()];
}
