// The language of a study document.
//
// The chat is Turkish; the documents — worksheets, summaries, mock exams,
// quizzes, research reports — are English: the courses are taught in English,
// their exams are set in English, and a summary in another language than the
// lecture is one more thing to translate. The writers used to be told
// "Turkish" outright, so a student who asked for English still got Turkish.
//
// Code decides, by a rule the student can predict: English, unless the
// question (or the brief the conversation step wrote from it) asks for
// Turkish in so many words — "Türkçe yaz", "özeti Türkçe hazırla", "Türkçe
// olsun", "in Turkish". "Türkçe karşılıklarıyla", "Türkçe değil" do not count.
import type { MaterialLanguage } from '../../_shared/contracts/assistant.contract.ts';

const VERB = '(?:yaz|haz[ıi]rla|olu[şs]tur|[çc][ıi]kar|ver|anlat|[üu]ret|olsun|olmal[ıi]|d[üu]zenle|[çc]evir)';

/** "Türkçe" asking for itself: not "Türkçe değil", not "Türkçe karşılıkları/terimleri". */
const ASKS_TURKISH = new RegExp(
  `(?<!\\p{L})t[üu]rk[çc]e(?!\\s+(?:de[ğg]il|kar[şs][ıi]l|terim|ad[ıl]|isim))(?:\\s+[^\\s.!?]+){0,3}?\\s+${VERB}`,
  'u',
);
const IN_TURKISH = /(?<!\p{L})(?:in|into)\s+turkish(?!\p{L})/u;
const ASKS_ENGLISH = new RegExp(
  `(?<!\\p{L})ingilizce(?:\\s+[^\\s.!?]+){0,3}?\\s+${VERB}`,
  'u',
);
const IN_ENGLISH = /(?<!\p{L})(?:in|into)\s+english(?!\p{L})/u;

export function materialLanguage(...texts: readonly (string | null | undefined)[]): MaterialLanguage {
  const text = texts.filter(Boolean).join('\n').toLocaleLowerCase('tr');
  return ASKS_TURKISH.test(text) || IN_TURKISH.test(text) ? 'tr' : 'en';
}

/**
 * Resolves document language with an optional profile default (`quiz_settings.language`, 7.4).
 * Explicit Turkish or English instructions in the request/brief override the saved default.
 */
export function resolveMaterialLanguage(
  defaultLanguage: MaterialLanguage | undefined,
  ...texts: readonly (string | null | undefined)[]
): MaterialLanguage {
  const text = texts.filter(Boolean).join('\n').toLocaleLowerCase('tr');
  if (ASKS_TURKISH.test(text) || IN_TURKISH.test(text)) return 'tr';
  if (ASKS_ENGLISH.test(text) || IN_ENGLISH.test(text)) return 'en';
  return defaultLanguage ?? 'en';
}

/** The line every writer gets, so the student's Turkish data does not pull the document into Turkish. */
export function languageLine(language: MaterialLanguage): string {
  return language === 'en'
    ? 'LANGUAGE: English. Write the whole document in English — headings, questions, options, answers and ' +
        'explanations — even though the student\'s notes, mistakes and question are in Turkish. Keep the course\'s ' +
        'own English terms and notation.'
    : 'LANGUAGE: Turkish. The student asked for Turkish: write the whole document in Turkish, keeping the ' +
        'course\'s English terms in parentheses where they help.';
}
