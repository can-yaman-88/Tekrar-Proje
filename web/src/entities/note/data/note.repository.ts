import { NoteReviewResponseSchema, type NoteReviewResponse } from '@contracts/note-coach.contract';
import { BaseRepository } from '@shared/api/repository';
import { invokeEdgeFunction } from '@shared/api/supabase';
import { AppError, fromPostgrestError } from '@shared/lib/errors';
import type { PostgrestError } from '@supabase/supabase-js';
import type { IsoDate } from '@contracts/enums.contract';
import { NOTE_ROW_KINDS, type NoteLinkKind } from '@domain/note-links';
import type { Json } from '@shared/api/supabase';
import type { NoteLinkRow } from '../domain/links';
import { NOTE_LAYOUTS, type NoteLayout, type OwnNoteTemplate, type SavedNoteView } from '../domain/views';
import {
  cleanTags,
  NOTE_BODY_MAX,
  NOTE_KINDS,
  NOTE_TITLE_MAX,
  type NewNote,
  type Note,
  type NoteChanges,
  type NoteKind,
  type NoteOrigin,
  type NoteProperties,
  type NotePropertyValue,
  type NoteSnapshot,
  type NoteSnapshotReason,
  type QuizNote,
  QUIZ_NOTE_MAX,
} from '../domain/note';

const NOTE_COLUMNS = 'id, title, body, origin, course_id, topic_id, task_id, source_message_id, starred_at, created_at, updated_at';
/** Not merkezi's columns (20261101000100). */
const CENTER_COLUMNS = 'kind, daily_date, tags, archived_at';
/** A note's properties (20261101000300). */
const VIEW_COLUMNS = 'properties';
/** A note's MAS project and page (20261102000000). */
const PROJECT_COLUMNS =
  'mas_project_id, mas_page_id, project:mas_projects!notes_mas_project_fk(title, color), project_page:mas_project_pages!notes_mas_page_fk(title)';
const NOTE_JOINS =
  'course:courses!notes_course_fk(name, color_hex), topic:topics!notes_topic_fk(title, week_number), task:tasks!notes_task_fk(title), ' +
  'source:assistant_messages!notes_source_message_fk(thread_id)';
/**
 * How much of Not merkezi this database has, learnt on the first read: 4 —
 * projects too; 3 — properties; 2 — kinds, tags, daily notes and links; 1 —
 * the plain notes (db push pending). Each failed read steps one down.
 */
let schemaLevel: 1 | 2 | 3 | 4 = 4;
let centerReady: boolean | null = null;
const noteSelect = (): string =>
  schemaLevel === 4
    ? `${NOTE_COLUMNS}, ${CENTER_COLUMNS}, ${VIEW_COLUMNS}, ${PROJECT_COLUMNS}, ${NOTE_JOINS}`
    : schemaLevel === 3
      ? `${NOTE_COLUMNS}, ${CENTER_COLUMNS}, ${VIEW_COLUMNS}, ${NOTE_JOINS}`
      : schemaLevel === 2
        ? `${NOTE_COLUMNS}, ${CENTER_COLUMNS}, ${NOTE_JOINS}`
        : `${NOTE_COLUMNS}, ${NOTE_JOINS}`;
/** One step down after a read that named what this database lacks. */
function stepDown(): void {
  schemaLevel = schemaLevel === 4 ? 3 : schemaLevel === 3 ? 2 : 1;
  if (schemaLevel === 1) centerReady = false;
}
/** Whether kinds, tags, daily notes and links can be kept here; null until notes were read once. */
export const noteCenterReady = (): boolean | null => centerReady;
/** Whether properties, views and templates can be kept here; null until notes were read once. */
export const noteViewsReady = (): boolean | null => (centerReady === null ? null : schemaLevel >= 3);
/** Whether a note can sit in a MAS project here; null until notes were read once. */
export const noteProjectsReady = (): boolean | null => (centerReady === null ? null : schemaLevel === 4);
const NEEDS_PROJECTS_PUSH = 'Notları projelere bağlamak için veritabanı güncellemesi gerekiyor (supabase db push).';
const NEEDS_CENTER_PUSH = 'Not merkezi için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.';
const NEEDS_VIEWS_PUSH = 'Özellikler, görünümler ve şablonlar için veritabanı güncellemesi gerekiyor (supabase db push).';
const SNAPSHOT_REASONS: readonly NoteSnapshotReason[] = ['edit', 'rename', 'restore', 'assistant', 'tasks'];
const NEEDS_VERSIONS_PUSH = 'Sürüm geçmişi için veritabanı güncellemesi gerekiyor (supabase db push).';

/** What Ctrl+K finds. */
export type EverythingKind = 'note' | 'task' | 'topic' | 'course' | 'exam' | 'file';
const EVERYTHING_KINDS: readonly EverythingKind[] = ['note', 'task', 'topic', 'course', 'exam', 'file'];
export interface EverythingHit {
  kind: EverythingKind;
  id: string;
  title: string;
  detail: string;
  snippet: string | null;
  inTitle: boolean;
}

/** Postgres' "undefined table" and PostgREST's "no such table in the schema cache". */
const MISSING_TABLE = new Set(['42P01', 'PGRST205']);
/** Postgres' "undefined column" and PostgREST's "no such column" / "no such function" / "no such relationship". */
const MISSING_COLUMN = new Set(['42703', 'PGRST204', 'PGRST202', 'PGRST200']);
const NEEDS_DB_PUSH = 'Notlar için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.';
/** Learnt on the first read: false on a database without the notes tables (db push pending). */
let notesReady: boolean | null = null;
/** Whether notes can be kept here; null until they were read once. */
export const notesTablesReady = (): boolean | null => notesReady;

interface NoteRow {
  id: string;
  title: string;
  body: string;
  origin: string;
  course_id: string | null;
  topic_id: string | null;
  task_id: string | null;
  source_message_id: string | null;
  starred_at: string | null;
  created_at: string;
  updated_at: string;
  kind?: string;
  daily_date?: string | null;
  tags?: string[] | null;
  archived_at?: string | null;
  properties?: unknown;
  mas_project_id?: string | null;
  mas_page_id?: string | null;
  project?: { title: string; color: string | null } | null;
  project_page?: { title: string } | null;
  course: { name: string; color_hex: string | null } | null;
  topic: { title: string; week_number: number | null } | null;
  task: { title: string } | null;
  source: { thread_id: string } | null;
}

const ORIGINS: readonly NoteOrigin[] = ['own', 'assistant', 'quiz'];

/** A note's properties as the app reads them: plain values only. */
function propertiesOf(value: unknown): NoteProperties {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, NotePropertyValue> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (item === null || typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') out[key] = item;
  }
  return out;
}

function toNote(row: NoteRow): Note {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    origin: ORIGINS.includes(row.origin as NoteOrigin) ? (row.origin as NoteOrigin) : 'own',
    courseId: row.course_id,
    courseName: row.course?.name ?? null,
    courseColor: row.course?.color_hex ?? null,
    topicId: row.topic_id,
    topicTitle: row.topic?.title ?? null,
    topicWeek: row.topic?.week_number ?? null,
    taskId: row.task_id,
    taskTitle: row.task?.title ?? null,
    projectId: row.mas_project_id ?? null,
    projectTitle: row.project?.title ?? null,
    projectColor: row.project?.color ?? null,
    projectPageId: row.mas_page_id ?? null,
    projectPageTitle: row.project_page?.title ?? null,
    sourceMessageId: row.source_message_id,
    sourceThreadId: row.source?.thread_id ?? null,
    starredAt: row.starred_at,
    kind: NOTE_KINDS.includes(row.kind as NoteKind) ? (row.kind as NoteKind) : 'general',
    dailyDate: row.daily_date ?? null,
    tags: row.tags ?? [],
    archivedAt: row.archived_at ?? null,
    properties: propertiesOf(row.properties),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface LinkRow {
  source_note_id: string;
  target_kind: string;
  target_key: string | null;
  target_note_id: string | null;
  target_course_id: string | null;
  target_topic_id: string | null;
  target_task_id: string | null;
  target_exam_id: string | null;
  target_mistake_id: string | null;
  target_file_id: string | null;
  heading: string | null;
  embed: boolean;
}

const LINK_KINDS: readonly NoteLinkKind[] = ['note', ...NOTE_ROW_KINDS];
const LINK_SELECT =
  'source_note_id, target_kind, target_key, target_note_id, target_course_id, target_topic_id, target_task_id, target_exam_id, target_mistake_id, target_file_id, heading, embed';
const LINK_PAGE = 1000;

function toLink(row: LinkRow): NoteLinkRow | null {
  if (!LINK_KINDS.includes(row.target_kind as NoteLinkKind)) return null;
  return {
    sourceId: row.source_note_id,
    kind: row.target_kind as NoteLinkKind,
    key: row.target_key,
    targetNoteId: row.target_note_id,
    targetRowId: row.target_course_id ?? row.target_topic_id ?? row.target_task_id ?? row.target_exam_id ?? row.target_mistake_id ?? row.target_file_id,
    heading: row.heading,
    embed: row.embed,
  };
}

const cleanTitle = (title: string): string => title.replace(/\s+/g, ' ').trim().slice(0, NOTE_TITLE_MAX);

/** A read that finds no notes table answers "no notes" (and remembers it); every other failure is thrown. */
function isMissing(error: PostgrestError | null): boolean {
  return error !== null && MISSING_TABLE.has(error.code);
}

const isMissingColumn = (error: PostgrestError | null): boolean => error !== null && MISSING_COLUMN.has(error.code);

export class NoteRepository extends BaseRepository {
  /** Every note of the student, the most recently changed first. */
  async list(): Promise<Note[]> {
    const read = () => this.db.from('notes').select(noteSelect()).order('updated_at', { ascending: false }).limit(3000);
    let { data, error } = await read();
    while (isMissingColumn(error) && schemaLevel > 1) {
      stepDown();
      ({ data, error } = await read());
    }
    if (isMissing(error)) {
      notesReady = false;
      return [];
    }
    if (error) throw fromPostgrestError(error, 'notes.list');
    notesReady = true;
    centerReady ??= true;
    return (data as unknown as NoteRow[]).map(toNote);
  }

  async get(id: string): Promise<Note | null> {
    const read = () => this.db.from('notes').select(noteSelect()).eq('id', id).maybeSingle();
    let { data, error } = await read();
    while (isMissingColumn(error) && schemaLevel > 1) {
      stepDown();
      ({ data, error } = await read());
    }
    if (isMissing(error)) {
      notesReady = false;
      return null;
    }
    if (error) throw fromPostgrestError(error, 'notes.get');
    return data ? toNote(data as unknown as NoteRow) : null;
  }

  /** Every [[link]] of the student's notes, as the database keeps them; none on a database without them. */
  async links(): Promise<NoteLinkRow[]> {
    const out: NoteLinkRow[] = [];
    for (let page = 0; page < 30; page++) {
      const { data, error } = await this.db
        .from('note_links')
        .select(LINK_SELECT)
        .order('source_note_id')
        .order('position')
        .range(page * LINK_PAGE, page * LINK_PAGE + LINK_PAGE - 1);
      if (isMissing(error)) return [];
      if (error) throw fromPostgrestError(error, 'note_links.list');
      for (const row of data as LinkRow[]) {
        const link = toLink(row);
        if (link) out.push(link);
      }
      if (data.length < LINK_PAGE) break;
    }
    return out;
  }

  /** The day's note: written now from `body` (the template) when the day has none. Returns its id. */
  async ensureDaily(date: IsoDate, body: string): Promise<string> {
    const { data, error } = await this.db.rpc('ensure_daily_note', { p_date: date, p_body: body });
    if (isMissingColumn(error) || isMissing(error)) throw new AppError('validation', NEEDS_CENTER_PUSH);
    if (error) throw fromPostgrestError(error, 'notes.ensure_daily');
    if (typeof data !== 'string') throw new AppError('unknown', 'Günün notu açılamadı.');
    return data;
  }

  private guard(error: PostgrestError | null, operation: string): void {
    if (isMissing(error)) {
      notesReady = false;
      throw new AppError('validation', NEEDS_DB_PUSH);
    }
    if (error) throw fromPostgrestError(error, operation);
  }

  async create(note: NewNote): Promise<void> {
    const userId = await this.requireUserId();
    const title = cleanTitle(note.title);
    if (!title) throw new AppError('validation', 'Nota bir ad ver.');
    if (note.body.length > NOTE_BODY_MAX) throw new AppError('validation', `Not en çok ${NOTE_BODY_MAX.toLocaleString('tr-TR')} karakter olabilir.`);
    const inProject = Boolean(note.place.projectId || note.place.projectPageId);
    if (inProject && schemaLevel < 4 && centerReady !== null) throw new AppError('validation', NEEDS_PROJECTS_PUSH);
    const { error } = await this.db.from('notes').insert({
      id: note.id,
      user_id: userId,
      title,
      body: note.body,
      origin: note.origin,
      // A project's note has no course, topic or task (the database lets them go too).
      course_id: inProject || note.place.topicId ? null : note.place.courseId,
      topic_id: inProject ? null : note.place.topicId,
      task_id: inProject ? null : (note.place.taskId ?? null),
      ...(inProject ? { mas_project_id: note.place.projectId ?? null, mas_page_id: note.place.projectPageId ?? null } : {}),
      source_message_id: note.sourceMessageId,
      ...(note.kind && note.kind !== 'general' ? { kind: note.kind } : {}),
      ...(note.tags && note.tags.length > 0 ? { tags: cleanTags(note.tags) } : {}),
      ...(note.properties && Object.keys(note.properties).length > 0 ? { properties: note.properties } : {}),
    });
    if (isMissingColumn(error)) throw new AppError('validation', inProject ? NEEDS_PROJECTS_PUSH : NEEDS_CENTER_PUSH);
    this.guard(error, 'notes.create');
  }

  async update(ids: readonly string[], changes: NoteChanges): Promise<void> {
    if (ids.length === 0) return;
    const patch: {
      title?: string;
      body?: string;
      course_id?: string | null;
      topic_id?: string | null;
      task_id?: string | null;
      mas_project_id?: string | null;
      mas_page_id?: string | null;
      starred_at?: string | null;
      kind?: string;
      tags?: string[];
      archived_at?: string | null;
      properties?: NoteProperties;
    } = {};
    if (changes.title !== undefined) {
      const title = cleanTitle(changes.title);
      if (!title) throw new AppError('validation', 'Nota bir ad ver.');
      patch.title = title;
    }
    if (changes.body !== undefined) {
      if (changes.body.length > NOTE_BODY_MAX) throw new AppError('validation', `Not en çok ${NOTE_BODY_MAX.toLocaleString('tr-TR')} karakter olabilir.`);
      patch.body = changes.body;
    }
    const toProject = Boolean(changes.place && (changes.place.projectId || changes.place.projectPageId));
    if (changes.place) {
      if (toProject && schemaLevel < 4 && centerReady !== null) throw new AppError('validation', NEEDS_PROJECTS_PUSH);
      // A course-wide note has no topic; a topic's note carries its course (the trigger sets it); a project's note has neither.
      patch.topic_id = toProject ? null : changes.place.topicId;
      patch.course_id = toProject || changes.place.topicId ? null : changes.place.courseId;
      patch.task_id = toProject ? null : (changes.place.taskId ?? null);
      // Out of a project too, where this database knows projects (else there is none to leave).
      if (toProject || schemaLevel === 4) {
        patch.mas_project_id = toProject ? (changes.place.projectId ?? null) : null;
        patch.mas_page_id = toProject ? (changes.place.projectPageId ?? null) : null;
      }
    }
    if (changes.starred !== undefined) patch.starred_at = changes.starred ? new Date().toISOString() : null;
    if (changes.kind !== undefined) patch.kind = changes.kind;
    if (changes.tags !== undefined) patch.tags = cleanTags(changes.tags);
    if (changes.archived !== undefined) patch.archived_at = changes.archived ? new Date().toISOString() : null;
    if (changes.properties !== undefined) patch.properties = changes.properties;
    const { error } = await this.db.from('notes').update(patch).in('id', [...ids]);
    if (isMissingColumn(error)) throw new AppError('validation', toProject ? NEEDS_PROJECTS_PUSH : changes.properties !== undefined ? NEEDS_VIEWS_PUSH : NEEDS_CENTER_PUSH);
    this.guard(error, 'notes.update');
  }

  async remove(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const { error } = await this.db.from('notes').delete().in('id', [...ids]);
    this.guard(error, 'notes.remove');
  }

  // --- Earlier versions -----------------------------------------------------------

  /** A note's earlier versions, newest first; none on a database without them (db push pending). */
  async snapshots(noteId: string): Promise<NoteSnapshot[]> {
    const { data, error } = await this.db
      .from('note_snapshots')
      .select('id, note_id, title, body, reason, created_at')
      .eq('note_id', noteId)
      .order('created_at', { ascending: false })
      .limit(60);
    if (isMissing(error)) return [];
    if (error) throw fromPostgrestError(error, 'note_snapshots.list');
    return data.map((row) => ({
      id: row.id,
      noteId: row.note_id,
      title: row.title,
      body: row.body,
      reason: (SNAPSHOT_REASONS as readonly string[]).includes(row.reason) ? (row.reason as NoteSnapshotReason) : 'edit',
      createdAt: row.created_at,
    }));
  }

  /** Brings a version back; the note as it stood is kept as a version first. */
  async restoreSnapshot(snapshotId: string): Promise<void> {
    const { error } = await this.db.rpc('restore_note_snapshot', { p_snapshot_id: snapshotId });
    if (isMissingColumn(error) || isMissing(error)) throw new AppError('validation', NEEDS_VERSIONS_PUSH);
    if (error) throw fromPostgrestError(error, 'notes.restore_snapshot');
  }

  /** A text rewritten on the student's word (corrections accepted, tasks taken out): it always leaves a version. */
  async writeBody(noteId: string, body: string, reason: 'assistant' | 'tasks'): Promise<void> {
    if (body.length > NOTE_BODY_MAX) throw new AppError('validation', `Not en çok ${NOTE_BODY_MAX.toLocaleString('tr-TR')} karakter olabilir.`);
    const { error } = await this.db.rpc('write_note_body', { p_note_id: noteId, p_body: body, p_reason: reason });
    if (isMissingColumn(error) || isMissing(error)) {
      // Without the versions (db push pending) the text is still written, as an ordinary save.
      await this.update([noteId], { body });
      return;
    }
    if (error) throw fromPostgrestError(error, 'notes.write_body');
  }

  /**
   * The Feynman check (note-coach): remarks on the note's blocks with the
   * smallest rewrite of each; nothing is written.
   */
  async review(noteId: string, focus: string | null): Promise<NoteReviewResponse> {
    return invokeEdgeFunction('note-coach', { action: 'review', noteId, focus }, NoteReviewResponseSchema, undefined, 130_000);
  }

  // --- One search over everything (Ctrl+K) ---------------------------------------

  /** Notes, tasks, topics, courses, exams and the library's files matching every word; none on a database without the search. */
  async searchEverything(query: string): Promise<EverythingHit[]> {
    const clean = query.trim();
    if (clean.length < 2) return [];
    const { data, error } = await this.db.rpc('search_everything', { p_query: clean });
    if (isMissingColumn(error) || isMissing(error)) return [];
    if (error) throw fromPostgrestError(error, 'search_everything');
    return (data ?? []).flatMap((row) =>
      (EVERYTHING_KINDS as readonly string[]).includes(row.kind)
        ? [{ kind: row.kind as EverythingKind, id: row.id, title: row.title, detail: row.detail ?? '', snippet: row.snippet ?? null, inTitle: row.in_title }]
        : [],
    );
  }

  // --- Saved views and the student's templates ----------------------------------

  async views(): Promise<SavedNoteView[]> {
    const { data, error } = await this.db.from('note_views').select('id, name, layout, config, position').order('position').order('created_at');
    if (isMissing(error)) return [];
    if (error) throw fromPostgrestError(error, 'note_views.list');
    return data.map((row) => ({
      id: row.id,
      name: row.name,
      layout: (NOTE_LAYOUTS as readonly string[]).includes(row.layout) ? (row.layout as NoteLayout) : 'list',
      config: typeof row.config === 'object' && row.config !== null && !Array.isArray(row.config) ? (row.config as Record<string, unknown>) : {},
      position: row.position,
    }));
  }

  /** Writes a view under its id: a new one, or the same one changed. */
  async saveView(view: SavedNoteView): Promise<void> {
    const userId = await this.requireUserId();
    const row = { name: view.name.trim().slice(0, 60), layout: view.layout, config: view.config as Json, position: view.position };
    const { data: existing, error: readError } = await this.db.from('note_views').select('id').eq('id', view.id).maybeSingle();
    if (isMissing(readError)) throw new AppError('validation', NEEDS_VIEWS_PUSH);
    if (readError) throw fromPostgrestError(readError, 'note_views.read');
    const { error } = existing
      ? await this.db.from('note_views').update(row).eq('id', view.id)
      : await this.db.from('note_views').insert({ id: view.id, user_id: userId, ...row });
    if (isMissing(error)) throw new AppError('validation', NEEDS_VIEWS_PUSH);
    if (error) throw fromPostgrestError(error, 'note_views.save');
  }

  async removeView(id: string): Promise<void> {
    const { error } = await this.db.from('note_views').delete().eq('id', id);
    if (error && !isMissing(error)) throw fromPostgrestError(error, 'note_views.remove');
  }

  async templates(): Promise<OwnNoteTemplate[]> {
    const { data, error } = await this.db.from('note_templates').select('id, name, description, kind, title, body, tags, properties').order('name');
    if (isMissing(error)) return [];
    if (error) throw fromPostgrestError(error, 'note_templates.list');
    return data.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      kind: NOTE_KINDS.includes(row.kind as NoteKind) && row.kind !== 'daily' ? (row.kind as Exclude<NoteKind, 'daily'>) : 'general',
      title: row.title,
      body: row.body,
      tags: row.tags ?? [],
      properties: propertiesOf(row.properties),
    }));
  }

  async saveTemplate(template: OwnNoteTemplate): Promise<void> {
    const userId = await this.requireUserId();
    const row = {
      name: template.name.trim().slice(0, 60),
      description: template.description.trim().slice(0, 200),
      kind: template.kind,
      title: template.title.slice(0, 200),
      body: template.body.slice(0, 50_000),
      tags: cleanTags(template.tags),
      properties: template.properties as Json,
    };
    const { data: existing, error: readError } = await this.db.from('note_templates').select('id').eq('id', template.id).maybeSingle();
    if (isMissing(readError)) throw new AppError('validation', NEEDS_VIEWS_PUSH);
    if (readError) throw fromPostgrestError(readError, 'note_templates.read');
    const { error } = existing
      ? await this.db.from('note_templates').update(row).eq('id', template.id)
      : await this.db.from('note_templates').insert({ id: template.id, user_id: userId, ...row });
    if (isMissing(error)) throw new AppError('validation', NEEDS_VIEWS_PUSH);
    if (error) throw fromPostgrestError(error, 'note_templates.save');
  }

  async removeTemplate(id: string): Promise<void> {
    const { error } = await this.db.from('note_templates').delete().eq('id', id);
    if (error && !isMissing(error)) throw fromPostgrestError(error, 'note_templates.remove');
  }

  // --- A quiz's notes -----------------------------------------------------------

  /** The notes of one quiz, by question; none on a database without them. */
  async quizNotes(quizId: string): Promise<QuizNote[]> {
    const { data, error } = await this.db.from('quiz_notes').select('question_id, body, updated_at').eq('quiz_id', quizId);
    if (isMissing(error)) return [];
    if (error) throw fromPostgrestError(error, 'quiz_notes.list');
    return data.map((row) => ({ questionId: row.question_id, body: row.body, updatedAt: row.updated_at }));
  }

  /** Writes a question's note, or — blank — takes it away. */
  async saveQuizNote(input: { messageId: string; quizId: string; questionId: string; body: string }): Promise<void> {
    const body = input.body.trim();
    if (!body) {
      const { error } = await this.db.from('quiz_notes').delete().eq('quiz_id', input.quizId).eq('question_id', input.questionId);
      this.guard(error, 'quiz_notes.remove');
      return;
    }
    if (body.length > QUIZ_NOTE_MAX) throw new AppError('validation', `Bir soruya en çok ${QUIZ_NOTE_MAX.toLocaleString('tr-TR')} karakterlik not yazılır.`);
    const userId = await this.requireUserId();
    const { error } = await this.db.from('quiz_notes').upsert(
      { user_id: userId, message_id: input.messageId, quiz_id: input.quizId, question_id: input.questionId, body },
      { onConflict: 'user_id,quiz_id,question_id' },
    );
    this.guard(error, 'quiz_notes.save');
  }
}

export const noteRepository = new NoteRepository();
