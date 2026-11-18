// Is a mistake-book entry concrete enough to learn from?
//
// "Gauss yüzeyinde açıyı kosinüs yerine sinüs aldım" says what went wrong —
// a card can set that trap again. "İntegralde zorlandım", "Carnot seti:
// takıldım" or a bare topic name say only that something was hard: reading
// them again fixes nothing, and a card made from them asks nothing. Code
// screens the obvious ones out before a model is asked; the model judges the
// rest (card-writer: eligible).

/** Words that say what exactly went wrong: an entry with one is concrete. */
const CONCRETE_MARK =
  /(yanlış|ters|unut|yerine|karıştır|sandım|almadım|yazmadım|çevirmedim|seçtim|eksik|fazla|işaret|birim|payda|katsayı|sabiti|yönünü|=)/i;
/** Words of a difficulty, not of a mistake. */
const DIFFICULTY_MARK =
  /(zorland|zorlanıyor|zorlanma|takıld|takılıyor|anlamad|anlayamad|anlamıyor|zor gel|bocala|kafam karış|yapamad|çözemed|emin değil|oturmad)/i;
/** What the check-in used to write when the report gave no reason. */
const FILLER = /(: (takıldım|anlamadan ilerledim)$)|(: isabet \d+\/\d+$)|(^ek çalışma: isabet \d+\/\d+$)/i;

const fold = (text: string): string => text.toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();

/**
 * The sentence names a difficulty, not a mistake: the check-in's filler, the
 * label alone, or a short "…de zorlandım" with nothing concrete in it.
 */
export function isVagueMistakeText(body: string, concept: string | null = null): boolean {
  const text = body.trim();
  if (text.length < 2) return true;
  if (FILLER.test(text)) return true;
  if (concept !== null && fold(text) === fold(concept)) return true;
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words <= 2 && !CONCRETE_MARK.test(text)) return true;
  return words <= 6 && DIFFICULTY_MARK.test(text) && !CONCRETE_MARK.test(text);
}

export type MistakeCardGate = 'ok' | 'vague';

/**
 * Whether an entry is worth asking a writer for a card: a concrete sentence,
 * or a vague one whose correction ("Doğrusu") says the rule. A vague sentence
 * without one makes no card.
 */
export function mistakeCardGate(entry: { body: string; concept: string | null; correction: string | null }): MistakeCardGate {
  const correction = entry.correction?.trim() ?? '';
  if (correction.length >= 3) return 'ok';
  return isVagueMistakeText(entry.body, entry.concept) ? 'vague' : 'ok';
}
