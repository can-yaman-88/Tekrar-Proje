// A text written again by an outside AI — a note, a project page, a scratchpad —
// whole, at its end, or piece by piece. Shared by the study side's note tools
// and the MAS tools: it reads and writes nothing.
const NOTE_BODY_MAX = 100_000;

export interface BodyEdit {
  markdown?: string;
  append?: string;
  replace?: readonly { find: string; with: string }[];
}

/**
 * The note's new text, or why it cannot be made. A replacement must find its
 * text exactly once: a word that occurs twice would change the wrong place.
 */
export function editedBody(body: string, edit: BodyEdit, max = NOTE_BODY_MAX): { body: string } | { error: string } {
  const ways = [edit.markdown !== undefined, edit.append !== undefined, (edit.replace?.length ?? 0) > 0].filter(Boolean).length;
  if (ways > 1) return { error: 'markdown, append ve replace birlikte verilemez: birini seç.' };
  let next = body;
  if (edit.markdown !== undefined) next = edit.markdown;
  if (edit.append !== undefined) next = body.trim() ? `${body.replace(/\s+$/, '')}\n\n${edit.append}` : edit.append;
  for (const [index, item] of (edit.replace ?? []).entries()) {
    const first = next.indexOf(item.find);
    if (first < 0) return { error: `replace ${index + 1}: metin notta bulunamadı. Önce güncel hâlini oku (read_note ya da mas_read_project).` };
    if (next.indexOf(item.find, first + 1) >= 0) return { error: `replace ${index + 1}: metin notta birden çok yerde geçiyor; daha uzun bir parça ver.` };
    next = `${next.slice(0, first)}${item.with}${next.slice(first + item.find.length)}`;
  }
  if (next.length > max) return { error: `Metin en çok ${max.toLocaleString('tr-TR')} karakter olabilir.` };
  return { body: next };
}

