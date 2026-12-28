// canli-kontrol.sh, which sites part: run for real, with stand-ins for the Supabase CLI and curl on the PATH.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = 'https://tekrar.example';
const sha = (text) => createHash('sha256').update(text).digest('hex');

/** The lines the script prints when the project holds these secrets and its functions answer browsers like this. */
function run({ secrets, allow }) {
  const dir = mkdtempSync(join(tmpdir(), 'kontrol-'));
  try {
    for (const folder of ['scripts', 'supabase/migrations', 'supabase/.temp', 'node_modules/.bin', 'bin']) mkdirSync(join(dir, folder), { recursive: true });
    cpSync(join(repo, 'scripts/canli-kontrol.sh'), join(dir, 'scripts/canli-kontrol.sh'));
    writeFileSync(join(dir, 'supabase/migrations/20260101000000_bir.sql'), '');
    writeFileSync(join(dir, 'supabase/.temp/project-ref'), 'deneme');
    const tool = (path, body) => {
      writeFileSync(join(dir, path), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(join(dir, path), 0o755);
    };
    tool('node_modules/.bin/supabase', `[[ "$1" == secrets ]] && printf '%s\\n' '${secrets.join("' '")}'; exit 0`);
    // Answers a preflight as the functions would; everything else is out of reach.
    tool('bin/curl', `for a in "$@"; do [[ "$a" == "Origin: "* ]] && o="\${a#Origin: }"; done; [[ -n "\${o:-}" ]] || exit 7
case "${allow}" in '*') r='*';; "$o") r="$o";; *) r='';; esac
printf 'HTTP/2 204\\r\\n'; [[ -n "$r" ]] && printf 'access-control-allow-origin: %s\\r\\n' "$r"; exit 0`);
    return execFileSync('bash', [join(dir, 'scripts/canli-kontrol.sh')], { env: { ...process.env, SITE, HOME: dir, PATH: `${join(dir, 'bin')}:${process.env.PATH}` }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const secret = (name, value) => `  ${name} | ${sha(value)}`;

test('adres doğru, yeni fonksiyonlar yayında: ikisi de ✓', () => {
  const out = run({ secrets: [secret('TEKRAR_WEB_URL', SITE)], allow: SITE });
  assert.match(out, /✓ Sunucuya yazılı adres bu site/);
  assert.match(out, /✓ Fonksiyonlara yalnız bu site bağlanabiliyor/);
});

test('sonda / ile yazılmış adres de doğru sayılır', () => {
  assert.match(run({ secrets: [secret('TEKRAR_WEB_URL', `${SITE}/`)], allow: SITE }), /✓ Sunucuya yazılı adres bu site/);
});

test('yanlış adres yayından önce söylenir: eski fonksiyonlar her siteye cevap verirken bile', () => {
  const out = run({ secrets: [secret('TEKRAR_WEB_URL', 'https://baska.example')], allow: '*' });
  assert.match(out, /✗ Sunucuya yazılı adres bu site değil/);
  assert.match(out, /secrets set TEKRAR_WEB_URL=https:\/\/tekrar\.example/);
});

test('adres hiç yazılmamışsa nasıl yazılacağını söyler', () => {
  assert.match(run({ secrets: [secret('LLM_MODEL', 'x')], allow: '*' }), /✗ Rondelet'in adresi sunucuya yazılmamış/);
});

test('site dışarıda kaldıysa söyler', () => {
  assert.match(run({ secrets: [secret('TEKRAR_WEB_URL', 'https://baska.example')], allow: 'https://baska.example' }), /✗ Site sunucu fonksiyonlarına bağlanamıyor/);
});
