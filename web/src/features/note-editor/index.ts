import { lazy } from 'react';

/** The Markdown editor (CodeMirror 6): loaded only when a note is opened for writing. */
export const NoteEditor = lazy(() => import('./ui/NoteEditor'));
export type { NoteEditorHandle, NoteEditorProps } from './ui/NoteEditor';
export { SaveStatus } from './ui/SaveStatus';
export { clearNoteDrafts, dropNoteDraft, readNoteDraft, useNoteAutosave, type NoteDraft, type NoteText, type SaveState } from './model/useNoteAutosave';
export { matchSlash, SLASH_COMMANDS, type SlashCommand } from './model/slash';
export type { NoteParts } from './model/completions';
