// Yedek betiklerinin ortak parçaları. Yalnız Node'un kendi modülleri: sunucuda
// ek paket kurmadan çalışır. Kullanımı: docs/yedek.md
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = fileURLToPath(new URL('../..', import.meta.url));

/** The CLI package.json pins: `npx supabase` alone would fetch the newest, whose flags differ since 3.0. */
const CLI_VERSION = '2.117.0';

export const defaultRoot = () => join(homedir(), 'tekrar-yedek');

/** Reads `--ad değer` and `--ad`; everything else is a plain argument. */
export function readArgs(argv, withValue) {
  const options = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) rest.push(arg);
    else if (withValue.includes(arg.slice(2))) options[arg.slice(2)] = argv[++i];
    else options[arg.slice(2)] = true;
  }
  return { options, rest };
}

/** The Supabase CLI: SUPABASE_CLI when set (CI), the repo's own copy, else npx with the pinned version. */
export function supabaseCli() {
  if (process.env.SUPABASE_CLI) return [process.env.SUPABASE_CLI];
  const own = join(REPO, 'node_modules', '.bin', 'supabase');
  return existsSync(own) ? [own] : ['npx', '--yes', `supabase@${CLI_VERSION}`];
}

/** Runs a program; its output comes back as text, a failure as an Error with what it said. */
export function run(command, args, { input, env } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: REPO, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.on('error', fail);
    child.on('close', (code) =>
      code === 0 ? done(out) : fail(new Error(`${[command, ...args].join(' ')} başarısız (${code}): ${err.trim().slice(-800)}`)),
    );
    if (input && typeof input.pipe === 'function') input.pipe(child.stdin);
    else child.stdin.end(input ?? '');
    // A program that stops reading early (psql on an error) reports itself through its exit code.
    child.stdin.on('error', () => {});
  });
}

export const supabase = (args) => {
  const [command, ...first] = supabaseCli();
  return run(command, [...first, ...args]);
};

/** The newest migration file's number in a checkout ("20261215170000"). */
export async function lastMigration(repo = REPO) {
  const files = await readdir(join(repo, 'supabase', 'migrations'));
  return files.map((name) => /^(\d+)_.*\.sql$/.exec(name)?.[1]).filter(Boolean).sort().at(-1) ?? null;
}

/** `COPY "public"."tasks" ("id", "title") FROM stdin;` → its table and columns; null for any other line. */
export function copyHeader(line) {
  const match = /^COPY "?([^".]+)"?\."?([^" (]+)"? \((.*)\) FROM stdin;$/.exec(line);
  if (!match) return null;
  return { schema: match[1], table: match[2], columns: match[3].split(', ').map((name) => name.replace(/^"|"$/g, '')) };
}

/** A COPY text field as the value it stands for; null for \N. */
export function copyValue(field) {
  if (field === '\\N') return null;
  const named = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
  return field.replace(/\\(.)/g, (_, char) => named[char] ?? char);
}

/**
 * Which backups stay: the newest `days`, and beyond them the newest of each
 * of the last `weeks` weeks. Names are the folders' times ("2026-12-28T0330").
 */
export function backupsToKeep(names, { days = 14, weeks = 8 } = {}) {
  const newestFirst = names.filter((name) => /^\d{4}-\d{2}-\d{2}T\d{4}$/.test(name)).sort().reverse();
  const keep = new Set(newestFirst.slice(0, days));
  const seen = new Set();
  for (const name of newestFirst) {
    const day = Math.floor(Date.parse(`${name.slice(0, 10)}T00:00:00Z`) / 86_400_000);
    // Day 0 (1970-01-01) was a Thursday: +3 makes weeks start on Monday.
    const week = Math.floor((day + 3) / 7);
    if (seen.has(week)) continue;
    if (seen.size >= weeks) break;
    seen.add(week);
    keep.add(name);
  }
  return keep;
}

/** A library file's place under a folder; refuses a name that would leave it. */
export function insideFolder(folder, ...parts) {
  const root = resolve(folder);
  const target = resolve(root, ...parts);
  if (target !== root && !target.startsWith(root + sep)) throw new Error(`Klasörün dışına çıkan dosya adı: ${parts.join('/')}`);
  return target;
}

/** The request headers of a project's service key, old (JWT) or new (sb_secret_…). */
export const keyHeaders = (key) => (key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` });

/** Runs `work` over the items, a few at a time. */
export async function eachOf(items, atOnce, work) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(atOnce, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
}

export const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
