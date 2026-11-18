import type { ReasoningEffort } from '../domain/reasoning-effort.ts';
import type { Env } from '../env.ts';
import { LlmError } from '../errors.ts';
import { GeminiProvider } from './gemini.ts';
import { catalogueReasoning } from './model-reasoning.ts';
import { OpenAiCompatibleProvider } from './openai-compatible.ts';
import type { LlmProvider } from './provider.ts';

export type { FilePart, ImagePart, LlmProvider, LlmProviderName, StructuredRequest, StructuredResult } from './provider.ts';

/**
 * Defaults only — pin the exact model per environment with LLM_MODEL.
 * On OpenRouter pick a model that supports strict structured outputs.
 */
const DEFAULT_MODELS = {
  openai: 'gpt-5-mini',
  openrouter: 'google/gemini-2.5-flash',
  gemini: 'gemini-2.5-flash',
} as const;

const PROJECT_KEY: Record<Env['LLM_PROVIDER'], (env: Env) => string | undefined> = {
  openai: (env) => env.OPENAI_API_KEY,
  openrouter: (env) => env.OPENROUTER_API_KEY,
  gemini: (env) => env.GEMINI_API_KEY,
};

/**
 * `modelOverride` and `apiKeyOverride` are the student's own settings; both
 * fall back to the deployment's. A deployment may legitimately ship without a
 * key of its own — then the student's key is the only one there is, and its
 * absence has to say so in words they can act on.
 */
/** The model a call will ask for: the student's pick, the deployment's, or the default. */
export function resolveModel(env: Env, modelOverride?: string | null): string {
  return modelOverride?.trim() || env.LLM_MODEL || DEFAULT_MODELS[env.LLM_PROVIDER];
}

/**
 * `effort` is the student's thinking level (Settings, or the conversation's);
 * null or absent lets the model think as it does by default.
 */
export function createLlmProvider(
  env: Env,
  modelOverride?: string | null,
  apiKeyOverride?: string | null,
  effort?: ReasoningEffort | null,
): LlmProvider {
  const model = resolveModel(env, modelOverride);
  const apiKey = apiKeyOverride?.trim() || PROJECT_KEY[env.LLM_PROVIDER](env) || '';
  if (!apiKey) {
    throw new LlmError('refused', `no api key configured for ${env.LLM_PROVIDER}`, {
      hint: 'Yapay zekâ anahtarı tanımlı değil. Ayarlar → Yapay zekâ modeli bölümünden OpenRouter anahtarını gir.',
    });
  }

  switch (env.LLM_PROVIDER) {
    case 'openai':
      return new OpenAiCompatibleProvider({
        name: 'openai',
        apiKey,
        model,
        timeoutMs: env.LLM_TIMEOUT_MS,
        maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
        baseUrl: env.LLM_BASE_URL ?? 'https://api.openai.com/v1',
        effort,
      });
    case 'openrouter': {
      const baseUrl = env.LLM_BASE_URL ?? 'https://openrouter.ai/api/v1';
      return new OpenAiCompatibleProvider({
        name: 'openrouter',
        apiKey,
        model,
        timeoutMs: env.LLM_TIMEOUT_MS,
        maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
        baseUrl,
        // Optional attribution shown on the OpenRouter dashboard.
        headers: { 'HTTP-Referer': 'https://tekrar.app', 'X-Title': 'Tekrar' },
        effort,
        reasoningOf: (id) => catalogueReasoning(baseUrl, apiKey, id),
      });
    }
    case 'gemini':
      return new GeminiProvider(apiKey, model, env.LLM_TIMEOUT_MS, env.LLM_MAX_OUTPUT_TOKENS, effort ?? null);
  }
}
