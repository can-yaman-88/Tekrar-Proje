// Opening Tekrar to many students must not bill the owner's key: with
// LLM_PROJECT_KEY_USERS set, only the listed accounts fall back on it.
import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import type { Env } from '../env.ts';
import { LlmError } from '../errors.ts';
import { createLlmProvider, mayUseProjectKey, projectKey, projectKeyUsers } from './index.ts';

const OWNER = '0b1c2d3e-0000-4000-8000-000000000001';
const STUDENT = '0b1c2d3e-0000-4000-8000-000000000002';

function env(extra: Partial<Env> = {}): Env {
  return { LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'sk-or-proje', ...extra } as Env;
}

Deno.test('R-10: liste yoksa kimse projenin anahtarını kullanamaz', () => {
  assertEquals(mayUseProjectKey(env(), STUDENT), false);
  assertEquals(mayUseProjectKey(env({ LLM_PROJECT_KEY_USERS: '  ' }), OWNER), false);
});

Deno.test('"*" herkese izin verir (tek kişilik kurulumun eski davranışı)', () => {
  assertEquals(projectKeyUsers(env({ LLM_PROJECT_KEY_USERS: '*' })), 'everyone');
  assertEquals(mayUseProjectKey(env({ LLM_PROJECT_KEY_USERS: '*' }), STUDENT), true);
});

Deno.test('liste varsa yalnızca listedeki hesaplar kullanabilir', () => {
  const e = env({ LLM_PROJECT_KEY_USERS: ` ${OWNER.toUpperCase()} , ` });
  assertEquals(mayUseProjectKey(e, OWNER), true);
  assertEquals(mayUseProjectKey(e, STUDENT), false);
});

Deno.test('"-" kimseye izin vermez', () => {
  assertEquals(mayUseProjectKey(env({ LLM_PROJECT_KEY_USERS: '-' }), OWNER), false);
});

Deno.test('projenin anahtarı sağlayıcıya göre okunur', () => {
  assertEquals(projectKey(env()), 'sk-or-proje');
  assertEquals(projectKey(env({ LLM_PROVIDER: 'gemini' })), null);
});

Deno.test('"*" ile anahtarsız çağrı projenin anahtarına düşer', () => {
  createLlmProvider(env({ LLM_PROJECT_KEY_USERS: '*' }), null, null);
});

Deno.test('R-10: liste yoksa anahtarsız çağrı projenin anahtarına düşmez', () => {
  const error = assertThrows(() => createLlmProvider(env(), null, null), LlmError);
  assertEquals(error.kind, 'refused');
});

Deno.test('liste varsa anahtarsız çağrı reddedilir ve öğrenciye ne yapacağı söylenir', () => {
  const error = assertThrows(() => createLlmProvider(env({ LLM_PROJECT_KEY_USERS: OWNER }), null, null), LlmError);
  assertEquals(error.kind, 'refused');
  assertEquals(String(error.hint).includes('Ayarlar → Yapay zekâ anahtarı'), true);
});

Deno.test('liste varken öğrencinin kendi anahtarı çalışır', () => {
  createLlmProvider(env({ LLM_PROJECT_KEY_USERS: OWNER }), null, 'sk-or-ogrenci');
});
