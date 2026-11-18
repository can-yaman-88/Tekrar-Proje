import type { IsoDate } from '@contracts/enums.contract';
import { formatLongDate, formatShortDate } from '@shared/lib/date';
import type { NoteKind } from './note';

/** What a template knows when a note is opened from it. */
export interface TemplateContext {
  /** The study day (before 04:00 it is still yesterday). */
  date: IsoDate;
  courseName?: string | null;
  topicTitle?: string | null;
}

export type NoteTemplateId = 'blank' | 'lecture' | 'concept' | 'feynman' | 'problem' | 'lab' | 'canvas';

export interface NoteTemplate {
  id: NoteTemplateId;
  label: string;
  description: string;
  kind: Exclude<NoteKind, 'daily'>;
  tags: readonly string[];
  title: (context: TemplateContext) => string;
  body: (context: TemplateContext) => string;
}

const lines = (...rows: string[]): string => `${rows.join('\n')}\n`;

/** A whiteboard with nothing on it yet (JSON Canvas, jsoncanvas.org). */
export const EMPTY_CANVAS = '{"nodes":[],"edges":[]}';

/** "Fizik II › Gauss Yasası", or what there is of it. */
const placeLine = ({ courseName, topicTitle }: TemplateContext): string | null =>
  courseName && topicTitle ? `${courseName} › ${topicTitle}` : (topicTitle ?? courseName ?? null);

/**
 * The note shapes a student starts from: headings and boxes to fill, never
 * filler text. Callouts are Obsidian's (`> [!ipucu]`), a `-` after the type
 * folds one shut — the hidden answers of a self-test.
 */
export const NOTE_TEMPLATES: readonly NoteTemplate[] = [
  {
    id: 'blank',
    label: 'Boş not',
    description: 'Başlıksız, şablonsuz bir sayfa.',
    kind: 'general',
    tags: [],
    title: (context) => context.topicTitle ?? 'Yeni not',
    body: () => '',
  },
  {
    id: 'lecture',
    label: 'Ders notu',
    description: 'Dersin ana fikirleri, formülleri, örnekleri ve anlamadıkların.',
    kind: 'lecture',
    tags: [],
    title: (context) => `${context.topicTitle ?? context.courseName ?? 'Ders notu'} · ${formatShortDate(context.date)}`,
    body: (context) => {
      const place = placeLine(context);
      return lines(
        '> [!bilgi] Ders',
        `> ${formatLongDate(context.date)}${place ? ` · ${place}` : ''}`,
        '',
        '## Ana fikirler',
        '',
        '- ',
        '',
        '## Tanımlar ve formüller',
        '',
        '$$',
        '',
        '$$',
        '',
        '## Örnekler',
        '',
        '## Anlamadıklarım',
        '',
        '- [ ] ',
        '',
        '> [!soru]- Kendimi sınayayım',
        '> 1. ',
      );
    },
  },
  {
    id: 'concept',
    label: 'Kavram notu',
    description: 'Tek bir kavram: tanımı, sezgisi, formülü, sık yapılan hatalar.',
    kind: 'concept',
    tags: [],
    title: (context) => context.topicTitle ?? 'Yeni kavram',
    body: () =>
      lines(
        '## Tanım',
        '',
        '## Sezgi',
        '',
        'Kendi cümlelerimle: ',
        '',
        '## Formül',
        '',
        '$$',
        '',
        '$$',
        '',
        '## Ne zaman kullanılır?',
        '',
        '> [!dikkat] Sık yapılan hatalar',
        '> - ',
        '',
        '## İlgili kavramlar',
        '',
        '- ',
      ),
  },
  {
    id: 'feynman',
    label: 'Feynman kağıdı',
    description: 'Konuyu hiç bilmeyen birine anlatır gibi yaz; takıldığın yer bilmediğin yerdir.',
    kind: 'feynman',
    tags: [],
    title: (context) => (context.topicTitle ?? context.courseName ? `Feynman: ${context.topicTitle ?? context.courseName}` : 'Feynman kağıdı'),
    body: () =>
      lines(
        '> [!ipucu] Feynman tekniği',
        '> Kitaba bakmadan, konuyu ilk kez duyan birine anlatır gibi yaz. Tıkandığın yeri işaretle, sonra kaynağa dön.',
        '',
        '## 1. Basitçe anlat',
        '',
        '## 2. Benzetme ya da örnek',
        '',
        '## 3. Takıldığım yerler',
        '',
        '- ',
        '',
        '## 4. Daha sade, yeniden',
        '',
        '> [!soru]- Kendime soru',
        '> **Soru:** ',
        '>',
        '> **Cevap:** ',
      ),
  },
  {
    id: 'problem',
    label: 'Soru çözümü',
    description: 'Verilenler, istenen, çözüm adımları ve sonucun kontrolü.',
    kind: 'general',
    tags: ['soru-çözümü'],
    title: (context) => (context.topicTitle ? `Soru: ${context.topicTitle}` : 'Soru çözümü'),
    body: () =>
      lines(
        '## Soru',
        '',
        '## Verilenler',
        '',
        '- ',
        '',
        '## İstenen',
        '',
        '## Çözüm',
        '',
        '1. ',
        '',
        '## Kontrol',
        '',
        '- Birimler tutuyor mu?',
        '- Büyüklük mantıklı mı?',
        '',
        '> [!hata]- Nerede takıldım?',
        '> ',
      ),
  },
  {
    id: 'lab',
    label: 'Laboratuvar raporu',
    description: 'Amaç, teori, yöntem, veri tablosu, hesaplar ve hata kaynakları.',
    kind: 'general',
    tags: ['lab'],
    title: (context) => (context.topicTitle ?? context.courseName ? `Lab: ${context.topicTitle ?? context.courseName}` : 'Laboratuvar raporu'),
    body: (context) =>
      lines(
        `> [!bilgi] ${formatLongDate(context.date)}${placeLine(context) ? ` · ${placeLine(context)}` : ''}`,
        '',
        '## Amaç',
        '',
        '## Teori',
        '',
        '## Malzemeler',
        '',
        '- ',
        '',
        '## Yöntem',
        '',
        '1. ',
        '',
        '## Veriler',
        '',
        '| Ölçüm | Değer | Birim |',
        '| --- | --- | --- |',
        '|  |  |  |',
        '',
        '## Hesaplamalar',
        '',
        '## Sonuç',
        '',
        '## Hata kaynakları',
        '',
        '- ',
      ),
  },
  {
    id: 'canvas',
    label: 'Beyaz tahta',
    description: 'Sonsuz tuval: kartlar, notlar ve oklar (JSON Canvas).',
    kind: 'canvas',
    tags: [],
    title: (context) => (context.topicTitle ? `${context.topicTitle} — tahta` : 'Beyaz tahta'),
    body: () => EMPTY_CANVAS,
  },
];

export const noteTemplate = (id: NoteTemplateId): NoteTemplate => NOTE_TEMPLATES.find((template) => template.id === id) ?? (NOTE_TEMPLATES[0] as NoteTemplate);

/** The day's note as it starts: what was done, learnt, where it got stuck, and tomorrow's list. */
export function dailyNoteBody(): string {
  return lines(
    '## Bugün ne yaptım?',
    '',
    '- ',
    '',
    '## Öğrendiklerim',
    '',
    '## Takıldığım yerler',
    '',
    '- ',
    '',
    '## Yarın için',
    '',
    '- [ ] ',
  );
}
