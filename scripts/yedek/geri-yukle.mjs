#!/usr/bin/env node
// Bir yedeği BU bilgisayardaki yerel Supabase'e geri yükler ve sayar.
//
//   npm run yedek:geri-yukle -- ~/tekrar-yedek/veri/2026-12-28T0030
//
// Önce `npx supabase start` çalışıyor olmalı. Canlı projeye hiç dokunmaz: yalnız
// `supabase_db_tekrar` kapsayıcısındaki yerel veritabanına yazar. Orada zaten
// hesap varsa durur; yine de yüklemek için --uzerine-yaz.
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { copyHeader, eachOf, insideFolder, keyHeaders, readArgs, readJson, run, supabase } from './ortak.mjs';

const DATABASE = 'supabase_db_tekrar';
/**
 * What comes back. Everything else a data dump holds belongs to the server it
 * came from: timers, the secret store, sign-in sessions (everyone signs in again).
 */
const wanted = (schema, table) =>
  schema === 'public' ||
  (schema === 'auth' && (table === 'users' || table === 'identities')) ||
  (schema === 'storage' && (table === 'buckets' || table === 'objects'));

const { options, rest } = readArgs(process.argv.slice(2), []);
const psql = (args, input) =>
  run('docker', ['exec', '-i', DATABASE, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { input });
const ask = async (sql) => (await psql(['-c', sql])).trim();

/** The columns each table has here: a newer or older server may lack one the backup carries. */
async function columnsHere() {
  const text = await ask(
    `select table_schema || '.' || table_name || ' ' || string_agg(column_name, ',')
       from information_schema.columns
      where table_schema in ('public', 'auth', 'storage') and is_generated = 'NEVER'
      group by table_schema, table_name`,
  );
  return new Map(text.split('\n').map((line) => {
    const [table, columns] = line.split(' ');
    return [table, new Set(columns.split(','))];
  }));
}

/** The dump's rows for the tables that come back, without columns this database does not know. */
export async function* restoreLines(lines, here, dropped = new Set()) {
  let state = null; // { keep: indexes | null } inside a COPY block that is written, 'skip' inside one that is not
  for await (const line of lines) {
    if (state === null) {
      const header = copyHeader(line);
      if (header) {
        const known = here.get(`${header.schema}.${header.table}`);
        if (!wanted(header.schema, header.table) || !known) {
          if (wanted(header.schema, header.table)) dropped.add(`${header.schema}.${header.table}`);
          state = 'skip';
          continue;
        }
        const indexes = header.columns.map((name, index) => ({ name, index })).filter(({ name }) => known.has(name));
        for (const name of header.columns) if (!known.has(name)) dropped.add(`${header.schema}.${header.table}.${name}`);
        state = { keep: indexes.length === header.columns.length ? null : indexes.map(({ index }) => index) };
        yield `COPY "${header.schema}"."${header.table}" (${indexes.map(({ name }) => `"${name}"`).join(', ')}) FROM stdin;\n`;
      } else if (/^SELECT pg_catalog\.setval\('"?public"?\./.test(line)) {
        yield `${line}\n`;
      }
      continue;
    }
    if (line === '\\.') {
      if (state !== 'skip') yield '\\.\n';
      state = null;
      continue;
    }
    if (state === 'skip') continue;
    if (state.keep === null) yield `${line}\n`;
    else {
      const cells = line.split('\t');
      yield `${state.keep.map((index) => cells[index]).join('\t')}\n`;
    }
  }
}

const EMPTY_FIRST = `
set session_replication_role = replica;
set client_encoding = 'UTF8';
set standard_conforming_strings = on;
do $$
declare v_table text;
begin
  for v_table in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'public' loop
    execute 'truncate table ' || v_table || ' cascade';
  end loop;
end $$;
delete from storage.objects;
delete from storage.buckets;
delete from auth.identities;
delete from auth.users;
`;

async function restoreFiles(backup, manifest) {
  const folder = join(dirname(dirname(backup)), 'dosyalar');
  if (manifest.dosyalar.length === 0) return { restored: 0, missing: [] };
  const status = JSON.parse(await supabase(['status', '-o', 'json']));
  const types = new Map(
    (await ask(`select bucket_id || '/' || name || E'\\t' || coalesce(metadata->>'mimetype', 'application/octet-stream') from storage.objects`))
      .split('\n').filter(Boolean).map((line) => line.split('\t')),
  );
  const missing = [];
  let restored = 0;
  await eachOf(manifest.dosyalar, 4, async (key) => {
    const [bucket, ...name] = key.split('/');
    const path = insideFolder(folder, bucket, ...name);
    if (!(await stat(path).then((s) => s.isFile(), () => false))) {
      missing.push(key);
      return;
    }
    const response = await fetch(`${status.API_URL}/storage/v1/object/${[bucket, ...name].map(encodeURIComponent).join('/')}`, {
      method: 'POST',
      headers: { ...keyHeaders(status.SERVICE_ROLE_KEY), 'Content-Type': types.get(key) ?? 'application/octet-stream', 'x-upsert': 'true' },
      body: await readFile(path),
    });
    const said = await response.text();
    if (response.ok) restored += 1;
    else missing.push(`${key} (${response.status}: ${said.slice(0, 120)})`);
  });
  return { restored, missing };
}

async function main() {
  if (!rest[0]) throw new Error('Yedeğin klasörünü yaz: npm run yedek:geri-yukle -- ~/tekrar-yedek/veri/<tarih>');
  const backup = resolve(rest[0]);
  const manifest = await readJson(join(backup, 'yedek.json')).catch(() => {
    throw new Error(`${backup} içinde yedek.json yok. Klasör bir yedek mi?`);
  });

  const here = await ask('select max(version) from supabase_migrations.schema_migrations').catch((error) => {
    throw new Error(`Yerel Supabase çalışmıyor gibi. Önce: npx supabase start (${error.message.slice(-160)})`);
  });
  if (manifest.sonMigration && here < manifest.sonMigration) {
    throw new Error(`Yerel veritabanı yedekten eski (${here} < ${manifest.sonMigration}). Önce: git pull, sonra npx supabase db reset`);
  }
  const accounts = Number(await ask('select count(*) from auth.users'));
  if (accounts > 0 && !options['uzerine-yaz']) {
    throw new Error(`Yerel veritabanında ${accounts} hesap var; yükleme onları siler. Eminsen sonuna --uzerine-yaz ekle.`);
  }

  const dropped = new Set();
  const columns = await columnsHere();
  async function* script() {
    yield EMPTY_FIRST;
    // Opened only here: a reader that waits for its first line loses the file and never ends.
    const input = createReadStream(join(backup, 'veri.sql.gz')).pipe(createGunzip());
    yield* restoreLines(createInterface({ input, crlfDelay: Infinity }), columns, dropped);
  }
  // One transaction: a backup that does not fit leaves the database as it was.
  await psql(['--single-transaction', '-f', '-'], Readable.from(script()));

  const wrong = [];
  let tables = 0;
  let total = 0;
  for (const [table, expected] of Object.entries(manifest.satirlar)) {
    const [schema, name] = table.split('.');
    if (!wanted(schema, name) || dropped.has(table)) continue;
    const found = Number(await ask(`select count(*) from "${schema}"."${name}"`));
    tables += 1;
    total += found;
    if (found !== expected) wrong.push(`${table}: yedekte ${expected}, burada ${found}`);
  }
  const files = await restoreFiles(backup, manifest);

  if (dropped.size > 0) console.log(`  Bu sürümde olmayan alanlar atlandı: ${[...dropped].join(', ')}`);
  if (wrong.length > 0) throw new Error(`Sayılar tutmadı:\n  ${wrong.join('\n  ')}`);
  console.log(`✓ Yedek geri yüklendi (${manifest.alindi} tarihli).`);
  console.log(`  ${manifest.satirlar['auth.users']} hesap, ${tables} tablo, ${total} satır yedekle aynı. ${files.restored} dosya yerinde.`);
  if (files.missing.length > 0) {
    console.error(`⚠ ${files.missing.length} dosya geri gelmedi:\n  ${files.missing.slice(0, 20).join('\n  ')}`);
    process.exitCode = 2;
  }
  console.log('  Şimdi web klasöründe `npm run dev` ile aç ve her zamanki e-posta ve şifrenle gir.');
}

if (process.argv[1] && import.meta.url.endsWith('/geri-yukle.mjs') && process.argv[1].endsWith('geri-yukle.mjs')) {
  main().catch((error) => {
    console.error(`✗ Geri yüklenemedi: ${error.message}`);
    process.exitCode = 1;
  });
}
