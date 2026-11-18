import { newBlockId, noteBlocks } from '@domain/note-blocks';
import { foldNoteText } from '@entities/note';

/** Where a slash command's text goes: in the line as it is, or on a line of its own. */
export type SlashPlacement = 'inline' | 'block';

export interface SlashCommand {
  id: string;
  label: string;
  /** Words it is also found by (English, Obsidian's, Notion's). */
  keywords: string;
  group: string;
  /**
   * A CodeMirror snippet: `${}` / `${Başlık}` are the fields Tab moves
   * through, the first one takes the cursor.
   */
  snippet: string;
  placement: SlashPlacement;
  /** After the text goes in, open the [[ menu. */
  thenLinks?: boolean;
  /** A snippet made when it is put in, from the note's text (a block id not taken yet). */
  make?: (text: string) => string;
}

const callout = (type: string, label: string, keywords: string): SlashCommand => ({
  id: `callout-${type}`,
  label,
  keywords: `callout kutu ${type} ${keywords}`,
  group: 'Kutular',
  snippet: `> [!${type}] \${${label}}\n> \${}`,
  placement: 'block',
});

/**
 * What "/" offers in a note: Notion's block menu, written as the Markdown it
 * stands for, so the note stays plain text the assistant and search can read.
 */
export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { id: 'h1', label: 'Başlık 1', keywords: 'heading h1 baslik buyuk', group: 'Metin', snippet: '# ${}', placement: 'block' },
  { id: 'h2', label: 'Başlık 2', keywords: 'heading h2 baslik orta', group: 'Metin', snippet: '## ${}', placement: 'block' },
  { id: 'h3', label: 'Başlık 3', keywords: 'heading h3 baslik kucuk', group: 'Metin', snippet: '### ${}', placement: 'block' },
  { id: 'bullet', label: 'Madde listesi', keywords: 'list bullet liste madde', group: 'Metin', snippet: '- ${}', placement: 'block' },
  { id: 'numbered', label: 'Numaralı liste', keywords: 'list numbered ordered sirali numara', group: 'Metin', snippet: '1. ${}', placement: 'block' },
  { id: 'todo', label: 'Yapılacak', keywords: 'todo task checkbox gorev kutucuk', group: 'Metin', snippet: '- [ ] ${}', placement: 'block' },
  { id: 'quote', label: 'Alıntı', keywords: 'quote blockquote alinti', group: 'Metin', snippet: '> ${}', placement: 'block' },
  { id: 'divider', label: 'Ayraç', keywords: 'divider hr line cizgi ayrac', group: 'Metin', snippet: '---\n${}', placement: 'block' },
  { id: 'math-block', label: 'Formül bloğu', keywords: 'math latex equation denklem formul blok', group: 'Mühendislik', snippet: '$$\n${}\n$$', placement: 'block' },
  { id: 'math-inline', label: 'Satır içi formül', keywords: 'math inline latex formul', group: 'Mühendislik', snippet: '$${}$', placement: 'inline' },
  { id: 'chem', label: 'Kimya formülü', keywords: 'chemistry ce mhchem kimya tepkime', group: 'Mühendislik', snippet: '$\\ce{${}}$', placement: 'inline' },
  { id: 'code', label: 'Kod bloğu', keywords: 'code kod program', group: 'Mühendislik', snippet: '```${dil}\n${}\n```', placement: 'block' },
  {
    id: 'table',
    label: 'Tablo',
    keywords: 'table tablo veri',
    group: 'Mühendislik',
    snippet: '| ${Sütun 1} | Sütun 2 |\n| --- | --- |\n| ${} |  |',
    placement: 'block',
  },
  {
    id: 'toggle',
    label: 'Açılır blok',
    keywords: 'toggle collapse fold gizli cevap katla acilir',
    group: 'Kutular',
    snippet: '> [!soru]- ${Soru}\n> ${Cevap}',
    placement: 'block',
  },
  callout('bilgi', 'Bilgi kutusu', 'info note'),
  callout('ipucu', 'İpucu', 'tip hint'),
  callout('dikkat', 'Dikkat', 'warning uyari'),
  callout('hata', 'Sık yapılan hata', 'mistake error danger'),
  callout('sinav', 'Sınav notu', 'exam sinav'),
  callout('tanim', 'Tanım', 'definition'),
  callout('formul', 'Formül kutusu', 'formula math'),
  callout('ornek', 'Örnek', 'example'),
  { id: 'blank', label: 'Gizli boşluk', keywords: 'cloze blank bosluk gizli kendini sina kart', group: 'Kendini sına', snippet: '{{${}}}', placement: 'inline' },
  {
    id: 'block-id',
    label: 'Blok kimliği (gömmek için)',
    keywords: 'block id blok kimlik gom embed ^',
    group: 'Bağlantı',
    snippet: ' ^blok',
    placement: 'inline',
    make: (text) => ` ^${newBlockId(new Set(noteBlocks(text).flatMap((block) => (block.id ? [block.id] : []))))}`,
  },
  { id: 'embed', label: 'Not göm', keywords: 'embed gom transclude not icerik', group: 'Bağlantı', snippet: '![[${}]]', placement: 'block', thenLinks: true },
  { id: 'link', label: 'Not bağlantısı', keywords: 'link wiki baglanti not konu gorev', group: 'Bağlantı', snippet: '[[${}]]', placement: 'inline', thenLinks: true },
  { id: 'web-link', label: 'Web bağlantısı', keywords: 'url web link adres', group: 'Bağlantı', snippet: '[${metin}](${https://})', placement: 'inline' },
];

/** The commands that match what was typed after "/", best first. */
export function matchSlash(query: string, commands: readonly SlashCommand[] = SLASH_COMMANDS): SlashCommand[] {
  const words = foldNoteText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...commands];
  const scored: { command: SlashCommand; score: number }[] = [];
  for (const command of commands) {
    const label = foldNoteText(command.label);
    const haystack = `${label} ${foldNoteText(command.keywords)}`;
    if (!words.every((word) => haystack.includes(word))) continue;
    const first = words[0] ?? '';
    scored.push({ command, score: label.startsWith(first) ? 0 : label.includes(first) ? 1 : 2 });
  }
  return scored.sort((a, b) => a.score - b.score).map((item) => item.command);
}
