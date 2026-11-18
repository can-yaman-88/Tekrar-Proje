import { nextRefTag, REF_TAG_PATTERN } from '@domain/ref-tags';
import type { MentionOption } from '@entities/assistant';

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Tags for refs handed in from outside (a starter card, "Asistana sor", an
 * edited question): a ref keeps a tag it already has unless another ref took
 * it first; the rest get the next free tag of their kind.
 */
export function tagRefs(incoming: readonly MentionOption[], already: readonly MentionOption[] = []): MentionOption[] {
  const taken = already.map((ref) => ref.tag);
  return incoming.map((ref) => {
    const own = ref.tag && REF_TAG_PATTERN.test(ref.tag) && !taken.includes(ref.tag) ? ref.tag : null;
    const tag = own ?? nextRefTag(ref.kind, taken);
    taken.push(tag);
    return { ...ref, tag };
  });
}

/**
 * A ready-made question names what it points at in full ("Carnot Çevrimi
 * konusunda…", "\"Vize 2023.pdf\" dosyasını özetle"); the chip already says
 * that, so the sentence gets the tag: "K1 konusunda…", "E1 dosyasını özetle".
 * Longer names go first, so a name inside another is not cut out of it.
 */
export function labelsToTags(text: string, refs: readonly MentionOption[]): string {
  const named = refs
    .filter((ref): ref is MentionOption & { tag: string } => Boolean(ref.tag) && ref.label.trim().length >= 2)
    .sort((a, b) => b.label.length - a.label.length);
  let out = text;
  for (const ref of named) {
    const label = escape(ref.label.trim());
    out = out.replace(new RegExp(`["“]${label}["”]|${label}`, 'g'), ref.tag);
  }
  return out;
}
