import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  isConflictPath,
  MAX_AGENT_FILE_BYTES,
  validateAgentContent,
  validateAgentPath,
} from '../_shared/domain/agent-files.ts';
import { buildVersionConflictError } from './tools-agent-files.ts';

Deno.test('validateAgentPath enforces relative paths, no traversal/backslashes/controls, and allowed extensions', () => {
  for (const good of [
    'memory/profil.md',
    '_Genel/hedefler.md',
    'memory/not (çakışma 2026-12-05 1430).md',
    'veri/sonuclar.csv',
    'taslak/formuller.tex',
    'ayarlar/index.json',
    'notlar/kisa.txt',
  ]) {
    const res = validateAgentPath(good);
    assertEquals(res.ok, true, good);
  }

  for (const bad of [
    '',
    '  memory/a.md',
    '/etc/passwd.md',
    '../gizli.md',
    'memory/../../gizli.md',
    'memory/./a.md',
    'memory\\a.md',
    'memory//a.md',
    'memory/a.md/',
    'C:/Users/x.md',
    'memory/a\x00.md',
    'memory/a\nb.md',
    'memory/script.sh',
    'memory/dosya.pdf',
    'memory/uzantisiz',
  ]) {
    const res = validateAgentPath(bad);
    assertEquals(res.ok, false, `Expected rejection for: ${JSON.stringify(bad)}`);
  }
});

Deno.test('validateAgentContent enforces 512 KB UTF-8 limit and detects conflict copy paths', () => {
  assertEquals(validateAgentContent('a'.repeat(MAX_AGENT_FILE_BYTES)).ok, true);
  const over = validateAgentContent('a'.repeat(MAX_AGENT_FILE_BYTES + 1));
  assertEquals(over.ok, false);
  assertEquals(over.sizeBytes, MAX_AGENT_FILE_BYTES + 1);

  assertEquals(isConflictPath('memory/profil (çakışma 2026-12-05 1430).md'), true);
  assertEquals(isConflictPath('memory/profil (çakışma 2026-12-05 1430-2).md'), true);
  assertEquals(isConflictPath('memory/profil.md'), false);
});

Deno.test('buildVersionConflictError carries VERSION_CONFLICT code, current version and current content', () => {
  const err = buildVersionConflictError({
    path: 'memory/profil.md',
    expectedVersion: 1,
    currentVersion: 3,
    currentContent: '# Güncel içerik',
    sha256: 'a'.repeat(64),
  });
  assertEquals(err.code, 'VERSION_CONFLICT');
  assertEquals(err.retryable, false);
  assertEquals(err.details?.currentVersion, 3);
  assertEquals(err.details?.currentContent, '# Güncel içerik');
  assert(err.message.includes('3'));
});
