import type { IsoDate } from '@contracts/enums.contract';
import type { Note, NoteKind, NoteProperties, NotePropertyValue } from './note';

/**
 * A note's properties (migration 20261101000300): a few the app knows —
 * status, confidence, a date, a source — offered per kind, and any the
 * student names. They are what the table, the board, the gallery and the
 * calendar read.
 */
export type PropertyType = 'status' | 'rating' | 'date' | 'text' | 'number' | 'checkbox';

export interface PropertyDef {
  key: string;
  label: string;
  type: PropertyType;
}

export type NoteStatus = 'taslak' | 'devam' | 'tekrar' | 'tamam';

export const NOTE_STATUSES: readonly { value: NoteStatus; label: string; tone: 'neutral' | 'primary' | 'warning' | 'success' }[] = [
  { value: 'taslak', label: 'Taslak', tone: 'neutral' },
  { value: 'devam', label: 'Devam ediyor', tone: 'primary' },
  { value: 'tekrar', label: 'Tekrar edilecek', tone: 'warning' },
  { value: 'tamam', label: 'Tamam', tone: 'success' },
];

export const KNOWN_PROPERTIES: Readonly<Record<string, PropertyDef>> = {
  status: { key: 'status', label: 'Durum', type: 'status' },
  confidence: { key: 'confidence', label: 'Güven', type: 'rating' },
  tarih: { key: 'tarih', label: 'Tarih', type: 'date' },
  kaynak: { key: 'kaynak', label: 'Kaynak', type: 'text' },
};

/** The properties each kind offers before any is filled in. */
export const KIND_PROPERTIES: Readonly<Record<NoteKind, readonly string[]>> = {
  general: ['status', 'tarih'],
  lecture: ['tarih', 'kaynak', 'status'],
  concept: ['confidence', 'status'],
  feynman: ['confidence', 'status'],
  daily: [],
  canvas: ['status'],
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const PROPERTY_KEY_MAX = 40;
export const PROPERTY_VALUE_MAX = 500;

/** How a property the app does not know is read: by the value it holds. */
function guessDef(key: string, value: NotePropertyValue): PropertyDef {
  const type: PropertyType = typeof value === 'boolean' ? 'checkbox' : typeof value === 'number' ? 'number' : typeof value === 'string' && ISO_DATE.test(value) ? 'date' : 'text';
  return { key, label: key, type };
}

export const propertyDef = (key: string, value: NotePropertyValue = null): PropertyDef => KNOWN_PROPERTIES[key] ?? guessDef(key, value);

/** The properties a note shows: its kind's first (filled or not), then every other one it holds. */
export function propertyRows(note: Pick<Note, 'kind' | 'properties'>): { def: PropertyDef; value: NotePropertyValue }[] {
  const keys = [...KIND_PROPERTIES[note.kind], ...Object.keys(note.properties).filter((key) => !KIND_PROPERTIES[note.kind].includes(key))];
  return keys.map((key) => ({ def: propertyDef(key, note.properties[key] ?? null), value: note.properties[key] ?? null }));
}

/** Properties as the database keeps them: empty values gone, keys and text cut to their limits. */
export function cleanProperties(properties: Readonly<Record<string, NotePropertyValue | undefined>>): NoteProperties {
  const out: Record<string, NotePropertyValue> = {};
  for (const [rawKey, value] of Object.entries(properties)) {
    const key = rawKey.replace(/\s+/g, ' ').trim().slice(0, PROPERTY_KEY_MAX);
    if (!key || value === undefined || value === null || value === '') continue;
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    out[key] = typeof value === 'string' ? value.slice(0, PROPERTY_VALUE_MAX) : value;
    if (Object.keys(out).length >= 30) break;
  }
  return out;
}

export const statusOf = (note: Pick<Note, 'properties'>): NoteStatus | null => {
  const value = note.properties.status;
  return NOTE_STATUSES.some((status) => status.value === value) ? (value as NoteStatus) : null;
};

export const confidenceOf = (note: Pick<Note, 'properties'>): number | null => {
  const value = note.properties.confidence;
  return typeof value === 'number' && value >= 1 && value <= 5 ? Math.round(value) : null;
};

/** The day a note stands on in the calendar: its own date, a daily note's day, else the day it was written. */
export function noteDateOf(note: Pick<Note, 'properties' | 'dailyDate' | 'createdAt'>): IsoDate {
  const own = note.properties.tarih;
  if (typeof own === 'string' && ISO_DATE.test(own)) return own;
  if (note.dailyDate) return note.dailyDate;
  const at = new Date(note.createdAt);
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

/** A property's value as one short line. */
export function propertyText(def: PropertyDef, value: NotePropertyValue): string {
  if (value === null || value === '') return '';
  switch (def.type) {
    case 'status':
      return NOTE_STATUSES.find((status) => status.value === value)?.label ?? String(value);
    case 'rating':
      return typeof value === 'number' ? `${'★'.repeat(Math.round(value))}${'☆'.repeat(Math.max(0, 5 - Math.round(value)))}` : String(value);
    case 'checkbox':
      return value === true ? 'Evet' : 'Hayır';
    case 'date':
      return typeof value === 'string' && ISO_DATE.test(value) ? new Date(`${value}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' }) : String(value);
    default:
      return String(value);
  }
}
