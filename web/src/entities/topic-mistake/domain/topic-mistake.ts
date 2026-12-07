import type { MistakeTag } from '@contracts/assistant.contract';
import { isVagueMistakeText } from '@domain/mistake-quality';

export type { MistakeTag };

/** Something the student got wrong, kept until they say they have it. */
export interface TopicMistake {
  id: string;
  topicId: string;
  /** What went wrong, in the student's own words — the part worth reading. */
  body: string;
  /** Short label for grouping ("Mol hesapları"); may repeat across entries. */
  concept: string | null;
  /**
   * "Doğrusu": the right way, next to what went wrong — written by the
   * student or the assistant. null until then (and on a database from before
   * it). Only an entry with one becomes a card by itself.
   */
  correction: string | null;
  taskId: string | null;
  /** Written down by a check-in, rather than by hand. */
  fromCheckin: boolean;
  createdAt: string;
  resolvedAt: string | null;
  /** Files kept on the entry: the problem it went wrong on, the notes that explain it. */
  fileCount: number;
  /** Structured error tags (C/M/S/T/A) from attempts or mistake updates (3.4). */
  tags?: MistakeTag[];
  /** Total times this mistake has been recorded/evidenced (1 initially; bumps on recurrence). */
  occurrences?: number;
  /** How many times this mistake returned after being resolved ("Geri döndü"). */
  reopenedCount?: number;
  /** Most recent timestamp the mistake was seen. */
  lastSeenAt?: string;
}

export const isOpenMistake = (mistake: Pick<TopicMistake, 'resolvedAt'>): boolean => mistake.resolvedAt === null;

/** A book entry with the names needed to file it under a course and topic. */
export interface TopicMistakeWithContext extends TopicMistake {
  topicTitle: string;
  /** Where the topic sits in the syllabus, so lists follow the course's own order. */
  topicWeek: number | null;
  topicPosition: number;
  courseLabel: string;
  /** The task it came up in, when there was one. */
  taskTitle: string | null;
}

/** What the database accepts: the sentence 2–300 characters, the label 2–120, the correction 1–600. */
export const MISTAKE_BODY_MAX = 300;
export const MISTAKE_CONCEPT_MAX = 120;
export const MISTAKE_CORRECTION_MAX = 600;

/** "Doğrusu" as it is kept: lines kept (a formula may need two), spaces tidied; empty is none. */
export function normalizeCorrection(text: string): string | null {
  const clean = text
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MISTAKE_CORRECTION_MAX)
    .trim();
  return clean.length > 0 ? clean : null;
}

/**
 * An entry that does not say what went wrong — "integral kısmında zorlandım",
 * "Carnot seti: takıldım", "İntegral" — which reading again fixes nothing.
 * The check-in wrote such entries until it learnt to tell them apart; the
 * mistake book offers to sharpen or delete them. Only the check-in's own
 * entries without a correction are judged: what the student wrote is theirs.
 * The words themselves are judged where the card writer judges them too
 * (@domain/mistake-quality).
 */
export function isVagueMistake(mistake: Pick<TopicMistake, 'body' | 'concept' | 'fromCheckin' | 'correction'>): boolean {
  if (!mistake.fromCheckin || mistake.correction !== null) return false;
  return isVagueMistakeText(mistake.body, mistake.concept);
}

/**
 * Cleans what the student typed. Returns null when there is nothing worth
 * keeping, so the form can say so before the database does.
 */
export function normalizeMistake(body: string, concept?: string | null): { body: string; concept: string | null } | null {
  const text = body.replace(/\s+/g, ' ').trim().slice(0, MISTAKE_BODY_MAX);
  if (text.length < 2) return null;
  const label = (concept ?? '').replace(/\s+/g, ' ').trim().slice(0, MISTAKE_CONCEPT_MAX);
  return { body: text, concept: label.length >= 2 ? label : null };
}

/**
 * How an entry reads in a list. The label is only worth showing when it adds
 * something the sentence does not already say.
 */
export function mistakeLabel(mistake: Pick<TopicMistake, 'concept' | 'body'>): string {
  const { concept, body } = mistake;
  if (concept === null) return body;
  return body.toLocaleLowerCase('tr').includes(concept.toLocaleLowerCase('tr')) ? body : `${concept} — ${body}`;
}

/** The label alone, when it is not already inside the sentence — for a chip above it. */
export function mistakeChip(mistake: Pick<TopicMistake, 'concept' | 'body'>): string | null {
  const { concept, body } = mistake;
  if (concept === null) return null;
  return body.toLocaleLowerCase('tr').includes(concept.toLocaleLowerCase('tr')) ? null : concept;
}
