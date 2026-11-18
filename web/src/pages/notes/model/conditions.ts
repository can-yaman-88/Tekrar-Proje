import { confidenceOf, foldNoteText, type Note, NOTE_KINDS, notePlaceKey, NOTE_STATUSES, statusOf } from '@entities/note';
import { z } from 'zod';

/**
 * The notes page's own filters, layered on top of the facets: every
 * condition must hold (AND). Kept in the address (`f`) and in saved views.
 */
export const ConditionSchema = z.discriminatedUnion('field', [
  z.object({ field: z.literal('status'), op: z.enum(['is', 'is_not', 'empty']), value: z.string().max(40).default('') }),
  z.object({ field: z.literal('confidence'), op: z.enum(['gte', 'lte', 'empty']), value: z.coerce.number().int().min(1).max(5).default(3) }),
  z.object({ field: z.literal('kind'), op: z.enum(['is', 'is_not']), value: z.string().max(20) }),
  z.object({ field: z.literal('course'), op: z.enum(['is', 'is_not']), value: z.string().max(60) }),
  z.object({ field: z.literal('tag'), op: z.enum(['has', 'not_has']), value: z.string().max(40) }),
  z.object({ field: z.literal('updated'), op: z.enum(['within', 'older']), value: z.coerce.number().int().min(1).max(3650).default(7) }),
  z.object({ field: z.literal('links'), op: z.enum(['gte', 'none']), value: z.coerce.number().int().min(0).max(999).default(1) }),
  z.object({ field: z.literal('property'), key: z.string().min(1).max(40), op: z.enum(['is', 'filled', 'empty']), value: z.string().max(200).default('') }),
]);
export type Condition = z.infer<typeof ConditionSchema>;
export type ConditionField = Condition['field'];

export const CONDITION_FIELD_LABEL: Record<ConditionField, string> = {
  status: 'Durum',
  confidence: 'Güven',
  kind: 'Tür',
  course: 'Ders / proje',
  tag: 'Etiket',
  updated: 'Son değişiklik',
  links: 'Gelen bağlantı',
  property: 'Özellik',
};

/** A new condition of a field, with a sensible first value. */
export function newCondition(field: ConditionField): Condition {
  switch (field) {
    case 'status':
      return { field, op: 'is', value: NOTE_STATUSES[0]?.value ?? 'taslak' };
    case 'confidence':
      return { field, op: 'lte', value: 2 };
    case 'kind':
      return { field, op: 'is', value: 'concept' };
    case 'course':
      return { field, op: 'is', value: 'general' };
    case 'tag':
      return { field, op: 'has', value: '' };
    case 'updated':
      return { field, op: 'within', value: 7 };
    case 'links':
      return { field, op: 'gte', value: 1 };
    case 'property':
      return { field, key: 'kaynak', op: 'filled', value: '' };
  }
}

export interface ConditionContext {
  backlinks: ReadonlyMap<string, number>;
  /** Now, for "changed within N days". */
  now: number;
}

const DAY = 86_400_000;

export function matchesCondition(note: Note, condition: Condition, context: ConditionContext): boolean {
  switch (condition.field) {
    case 'status': {
      const status = statusOf(note);
      return condition.op === 'empty' ? status === null : condition.op === 'is' ? status === condition.value : status !== condition.value;
    }
    case 'confidence': {
      const confidence = confidenceOf(note);
      if (condition.op === 'empty') return confidence === null;
      return confidence !== null && (condition.op === 'gte' ? confidence >= condition.value : confidence <= condition.value);
    }
    case 'kind':
      return condition.op === 'is' ? note.kind === condition.value : note.kind !== condition.value;
    case 'course': {
      // A course's id, `project:<id>` or "general": where the note sits, one level up.
      const place = notePlaceKey(note);
      return condition.op === 'is' ? place === condition.value : place !== condition.value;
    }
    case 'tag': {
      const wanted = foldNoteText(condition.value.replace(/^#/, '').trim());
      if (!wanted) return true;
      const has = note.tags.some((tag) => foldNoteText(tag) === wanted);
      return condition.op === 'has' ? has : !has;
    }
    case 'updated': {
      const age = context.now - new Date(note.updatedAt).getTime();
      return condition.op === 'within' ? age <= condition.value * DAY : age > condition.value * DAY;
    }
    case 'links': {
      const count = context.backlinks.get(note.id) ?? 0;
      return condition.op === 'none' ? count === 0 : count >= condition.value;
    }
    case 'property': {
      const value = note.properties[condition.key];
      const filled = value !== undefined && value !== null && value !== '';
      if (condition.op === 'filled') return filled;
      if (condition.op === 'empty') return !filled;
      return filled && foldNoteText(String(value)) === foldNoteText(condition.value);
    }
  }
}

export const applyConditions = (notes: readonly Note[], conditions: readonly Condition[], context: ConditionContext): Note[] =>
  conditions.length === 0 ? [...notes] : notes.filter((note) => conditions.every((condition) => matchesCondition(note, condition, context)));

/** Conditions read from the address (or a saved view); whatever does not parse is dropped. */
export function parseConditions(value: unknown): Condition[] {
  let raw: unknown = value;
  if (typeof value === 'string') {
    try {
      raw = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 12).flatMap((item) => {
    const parsed = ConditionSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

export const KIND_CHOICES = NOTE_KINDS.filter((kind) => kind !== 'daily');
