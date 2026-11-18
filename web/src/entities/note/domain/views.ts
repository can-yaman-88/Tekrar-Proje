import type { NoteKind, NoteProperties } from './note';

/** How a saved view lays the notes out (migration 20261101000300, note_views). */
export type NoteLayout = 'list' | 'table' | 'board' | 'gallery' | 'calendar';

export const NOTE_LAYOUTS: readonly NoteLayout[] = ['list', 'table', 'board', 'gallery', 'calendar'];

export const NOTE_LAYOUT_LABEL: Record<NoteLayout, string> = {
  list: 'Liste',
  table: 'Tablo',
  board: 'Pano',
  gallery: 'Galeri',
  calendar: 'Takvim',
};

/** A saved view of the notes page; its config is the page's own (filters, sort, grouping), kept as written. */
export interface SavedNoteView {
  id: string;
  name: string;
  layout: NoteLayout;
  config: Readonly<Record<string, unknown>>;
  position: number;
}

/** One of the student's own templates, beside the built-in ones. */
export interface OwnNoteTemplate {
  id: string;
  name: string;
  description: string;
  kind: Exclude<NoteKind, 'daily'>;
  /** The title a note starts with: {{konu}}, {{ders}}, {{tarih}} are filled in. */
  title: string;
  body: string;
  tags: string[];
  properties: NoteProperties;
}

/** A template's placeholders filled in: {{konu}} the topic, {{ders}} the course, {{tarih}} the day. */
export function fillTemplate(text: string, context: { topicTitle?: string | null; courseName?: string | null; date: string }): string {
  return text
    .replace(/\{\{\s*konu\s*\}\}/gi, context.topicTitle ?? '')
    .replace(/\{\{\s*ders\s*\}\}/gi, context.courseName ?? '')
    .replace(/\{\{\s*tarih\s*\}\}/gi, new Date(`${context.date}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }))
    .replace(/\s+—\s*$/, '')
    .trim();
}
