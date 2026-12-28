// What the student chose about the app itself, read once per request and
// handed to whoever plans or answers for them: which parts are off, and how
// they study a topic.
import { type AppModuleId, isAppModuleId, isModuleOpen } from './domain/modules.ts';
import { isStudyStyle, ORIGINAL_STYLE, type StudyStyle } from './domain/study-style.ts';
import { HttpError, ModuleClosedError } from './errors.ts';
import type { TypedClient } from './supabase.ts';

export interface StudentPreferences {
  /** The parts the student turned off (profiles.hidden_modules); ask with isModuleOpen(). */
  hiddenModules: readonly AppModuleId[];
  /** The shape their study takes (profiles.study_style); see domain/study-style.ts. */
  studyStyle: StudyStyle;
}

/** The same two answers from a profile row somebody already read. */
export const preferencesOf = (
  row: { hidden_modules: readonly string[]; study_style: string } | null,
): StudentPreferences => ({
  hiddenModules: (row?.hidden_modules ?? []).filter(isAppModuleId),
  studyStyle: isStudyStyle(row?.study_style) ? row.study_style : ORIGINAL_STYLE,
});

/** An account with every part on and the original loop: what tests and callers without a student use. */
export const DEFAULT_PREFERENCES: StudentPreferences = preferencesOf(null);

export async function readPreferences(client: TypedClient, userId: string): Promise<StudentPreferences> {
  const { data, error } = await client.from('profiles').select('hidden_modules, study_style').eq('id', userId).maybeSingle();
  // Never guessed: planning a closed part because one read failed would put
  // work on the board the student turned off.
  if (error) throw new HttpError('internal', 'Database error during load preferences.', { cause: error });
  return preferencesOf(data);
}

/**
 * The check in front of a button that writes for one part of the app: a card
 * proposed before the part was turned off, or a stale tab, can still press it.
 */
export async function requireModule(client: TypedClient, userId: string, module: AppModuleId): Promise<void> {
  const { hiddenModules } = await readPreferences(client, userId);
  if (!isModuleOpen(hiddenModules, module)) throw new ModuleClosedError(module);
}
