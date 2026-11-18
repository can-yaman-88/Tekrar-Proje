/**
 * What a file is, as a student looks for it: last year's midterm, the week's
 * slides, a homework and its solution, a formula sheet, a book chapter.
 * Guessed from the name when nobody says — the same rules as the database's
 * guess_attachment_category (supabase/migrations/20261018000000_file_library.sql).
 */
export const ATTACHMENT_CATEGORIES = ['lecture', 'exam', 'homework', 'solution', 'summary', 'reading', 'other'] as const;
export type AttachmentCategory = (typeof ATTACHMENT_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<AttachmentCategory, string> = {
  lecture: 'Ders notu',
  exam: 'Sınav',
  homework: 'Ödev ve soru',
  solution: 'Çözüm',
  summary: 'Özet',
  reading: 'Kaynak',
  other: 'Diğer',
};

/** One line under each kind in the pickers. */
export const CATEGORY_HINT: Record<AttachmentCategory, string> = {
  lecture: 'Slaytlar, ders notları, tahta fotoğrafı, konu anlatım videosu',
  exam: 'Çıkmış sorular, vize/final, quiz, deneme sınavı',
  homework: 'Ödevler, problem setleri, çalışma kağıtları',
  solution: 'Çözümler, cevap anahtarları',
  summary: 'Özetler, formül kağıtları',
  reading: 'Kitap bölümleri, makaleler, ek kaynaklar',
  other: 'Başka bir şey',
};

export const isCategory = (value: unknown): value is AttachmentCategory =>
  typeof value === 'string' && (ATTACHMENT_CATEGORIES as readonly string[]).includes(value);

/** Lower case with Turkish letters folded (ı→i, ş→s…), one character for one: for matching. */
export function foldTr(text: string | null | undefined): string {
  const from = 'İIıÇĞÖŞÜÂÎÛçğöşüâîû';
  const to = 'iiicgosuaiucgosuaiu';
  let out = '';
  for (const char of text ?? '') {
    const at = from.indexOf(char);
    out += at >= 0 ? to[at] : char;
  }
  return out.toLowerCase();
}

const RULES: [AttachmentCategory, RegExp][] = [
  ['exam', /(vize|final|butunleme|sinav|midterm|quiz|exam|cikmis|ara sinav|\bmt ?[12]\b|yoklama)/],
  ['solution', /(cozum|solution|cevap anahtari|answer key|cevaplar|answers|\bkey\b)/],
  ['homework', /(odev|homework|\bhw ?[0-9]|assignment|problem set|pset|alistirma|calisma kagidi|worksheet|sorular|\bsoru)/],
  ['summary', /(ozet|formul|summary|cheat ?sheet|kopya)/],
  ['lecture', /(slayt|slide|ders notu|notlar|lecture|\bhafta|\bweek|bolum|chapter|sunum|anlatim|tahta|youtube|youtu\.be)/],
  ['reading', /(kitap|book|makale|article|paper|kaynak|textbook)/],
];

/** "Fizik Vize 2023 Çözümleri.pdf" → exam; "Hafta 3 slaytları" → lecture. */
export function guessCategory(title: string | null | undefined, url: string | null = null): AttachmentCategory {
  const text = `${foldTr(title)} ${foldTr(url)}`;
  return RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';
}
