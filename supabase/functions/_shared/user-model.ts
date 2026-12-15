import { isReasoningEffort, type ReasoningEffort } from './domain/reasoning-effort.ts';
import { type Env, getEnv } from './env.ts';
import { mayUseProjectKey, projectKey, projectKeyUsers } from './llm/index.ts';
import type { TypedClient } from './supabase.ts';

/** The model choice, how hard it thinks, and the key that pays for it, read together. */
export interface UserLlmSettings {
  model: string | null;
  /**
   * The key a call uses: the student's own, or — when LLM_PROJECT_KEY_USERS
   * lists this account — the deployment's. Null when there is none to use.
   */
  apiKey: string | null;
  /** The thinking level from Settings; null lets the model think as it does by default. */
  effort: ReasoningEffort | null;
}

/** Postgres' "undefined column": a database from before the effort setting. */
const UNDEFINED_COLUMN = '42703';

/**
 * The model id and thinking level the student picked in Settings. Never
 * fatal: a failed read just means the project defaults are used.
 */
export async function readUserModelChoice(
  client: TypedClient,
  userId: string,
): Promise<{ model: string | null; effort: ReasoningEffort | null }> {
  const withEffort = await client.from('profiles').select('llm_model, llm_effort').eq('id', userId).maybeSingle();
  if (!withEffort.error) {
    const effort = withEffort.data?.llm_effort;
    return { model: withEffort.data?.llm_model ?? null, effort: isReasoningEffort(effort) ? effort : null };
  }
  if (withEffort.error.code !== UNDEFINED_COLUMN) {
    console.warn(JSON.stringify({ event: 'user_model_read_failed', userId, message: withEffort.error.message }));
    return { model: null, effort: null };
  }
  return { model: await readUserModel(client, userId), effort: null };
}

/**
 * The model id the student picked in Settings. Never fatal: a failed read just
 * means the project default is used.
 */
export async function readUserModel(client: TypedClient, userId: string): Promise<string | null> {
  const { data, error } = await client.from('profiles').select('llm_model').eq('id', userId).maybeSingle();
  if (error) {
    console.warn(JSON.stringify({ event: 'user_model_read_failed', userId, message: error.message }));
    return null;
  }
  return data?.llm_model ?? null;
}

/**
 * The student's own provider key, out of Vault.
 *
 * Only a service-role client can call this RPC; the key exists in the app's
 * reach for exactly as long as one HTTP request. A missing or failed read is
 * not fatal — the deployment's own key takes over.
 */
export async function readUserApiKey(client: TypedClient, userId: string): Promise<string | null> {
  const { data, error } = await client.rpc('read_llm_api_key', { p_user_id: userId });
  if (error) {
    console.warn(JSON.stringify({ event: 'user_key_read_failed', userId, message: error.message }));
    return null;
  }
  return typeof data === 'string' && data.length > 0 ? data : null;
}

/**
 * The key this account's calls use. Its own comes first. With
 * LLM_PROJECT_KEY_USERS="*", a missing one is left to the provider, which
 * falls back on the deployment's key; otherwise only the listed accounts get
 * the deployment's key, and everyone else needs their own (security R-10).
 */
export function keyFor(env: Env | null, userId: string, ownKey: string | null): string | null {
  if (ownKey) return ownKey;
  if (env === null || projectKeyUsers(env) === 'everyone') return null;
  return mayUseProjectKey(env, userId) ? projectKey(env) : null;
}

function envOrNull(): Env | null {
  try {
    return getEnv();
  } catch {
    return null;
  }
}

/** Both settings in one round trip, for the flows that need them together. */
export async function readUserLlmSettings(
  client: TypedClient,
  userId: string,
  env: Env | null = envOrNull(),
): Promise<UserLlmSettings> {
  const [choice, ownKey] = await Promise.all([readUserModelChoice(client, userId), readUserApiKey(client, userId)]);
  return { model: choice.model, effort: choice.effort, apiKey: keyFor(env, userId, ownKey) };
}
