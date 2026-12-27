#!/usr/bin/env node
// Bağlı Supabase projesinin tam yedeğini alır: veritabanı + yüklenen dosyalar.
//
//   npm run yedek:al                      → ~/tekrar-yedek içine
//   npm run yedek:al -- --klasor /yol     → başka bir klasöre
//   npm run yedek:al -- --yerel           → yerel Supabase'den (deneme, CI)
//
// Gereken: Docker, `npx supabase login` ve `npx supabase link` bir kez yapılmış
// olması. Şifre ya da anahtar istemez, hiçbirini yedeğe yazmaz; gizli kasadaki
// anahtarlar (yapay zekâ, Gmail, Moodle) yedeğe girmez, geri yükleyince yeniden
// girilir. Projede hiçbir şeyi değiştirmez.
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import {
  backupsToKeep, copyHeader, copyValue, defaultRoot, eachOf, insideFolder, keyHeaders, lastMigration, readArgs, readJson, REPO, run, supabase,
} from './ortak.mjs';

process.umask(0o077);
const { options } = readArgs(process.argv.slice(2), ['klasor']);
const root = options.klasor ?? defaultRoot();
const source = options.yerel ? ['--local'] : ['--linked'];

/** Rows per table and the library's files, read off the data dump as it stands. */
async function readDump(path) {
  const rows = {};
  const files = [];
  let table = null;
  for await (const line of createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity })) {
    if (!table) {
      table = copyHeader(line);
      if (table) rows[`${table.schema}.${table.table}`] = 0;
      continue;
    }
    if (line === '\\.') {
      table = null;
      continue;
    }
    rows[`${table.schema}.${table.table}`] += 1;
    if (table.schema === 'storage' && table.table === 'objects') {
      const cells = line.split('\t');
      const cell = (name) => copyValue(cells[table.columns.indexOf(name)] ?? '\\N');
      if (cell('bucket_id') && cell('name')) files.push({ bucket: cell('bucket_id'), name: cell('name'), updatedAt: cell('updated_at') ?? '' });
    }
  }
  return { rows, files };
}

/** Where the files are fetched from, with a key asked for on the spot and kept nowhere. */
async function storageAccess() {
  if (options.yerel) {
    const status = JSON.parse(await supabase(['status', '-o', 'json']));
    return { url: status.API_URL, key: status.SERVICE_ROLE_KEY };
  }
  const ref = (await readFile(join(REPO, 'supabase', '.temp', 'project-ref'), 'utf8')).trim();
  const keys = JSON.parse(await supabase(['projects', 'api-keys', '--project-ref', ref, '-o', 'json']));
  const key = keys.find((row) => row.name === 'service_role')?.api_key ?? keys.find((row) => String(row.api_key).startsWith('sb_secret_'))?.api_key;
  if (!key) throw new Error('Projenin dosyalarını okuyacak anahtar bulunamadı (supabase projects api-keys).');
  return { url: `https://${ref}.supabase.co`, key };
}

/** Downloads what is new or changed since the last backup; a file deleted in Tekrar stays here. */
async function copyFiles(files) {
  const folder = join(root, 'dosyalar');
  const indexPath = join(root, 'dosyalar.json');
  await mkdir(folder, { recursive: true });
  const index = await readJson(indexPath).catch(() => ({}));
  const missing = [];
  let fetched = 0;
  const wanted = [];
  for (const file of files) {
    const target = insideFolder(folder, file.bucket, file.name);
    const have = index[`${file.bucket}/${file.name}`] === file.updatedAt && (await stat(target).then((s) => s.isFile(), () => false));
    if (!have) wanted.push({ ...file, target });
  }
  if (wanted.length > 0) {
    const { url, key } = await storageAccess();
    await eachOf(wanted, 4, async (file) => {
      const path = [file.bucket, ...file.name.split('/')].map(encodeURIComponent).join('/');
      const response = await fetch(`${url}/storage/v1/object/${path}`, { headers: keyHeaders(key), signal: AbortSignal.timeout(300_000) });
      if (!response.ok) {
        await response.body?.cancel();
        missing.push(`${file.bucket}/${file.name} (${response.status})`);
        return;
      }
      await mkdir(dirname(file.target), { recursive: true });
      await writeFile(`${file.target}.yarim`, Buffer.from(await response.arrayBuffer()));
      await rename(`${file.target}.yarim`, file.target);
      index[`${file.bucket}/${file.name}`] = file.updatedAt;
      fetched += 1;
    });
    await writeFile(indexPath, JSON.stringify(index));
  }
  return { total: files.length, fetched, missing };
}

async function gzip(path) {
  await pipeline(createReadStream(path), createGzip(), createWriteStream(`${path}.gz`));
  await rm(path);
}

async function main() {
  await mkdir(join(root, 'veri'), { recursive: true });
  await chmod(root, 0o700);
  const now = new Date();
  const name = now.toISOString().slice(0, 16).replace(':', '');
  const work = join(root, 'veri', `${name}.yarim`);
  await rm(work, { recursive: true, force: true });
  await mkdir(work);
  try {
    // The schema is kept for reading; a restore builds it from the migrations (geri-yukle.mjs).
    await supabase(['db', 'dump', ...source, '-f', join(work, 'sema.sql')]);
    await supabase(['db', 'dump', ...source, '--data-only', '--use-copy', '-f', join(work, 'veri.sql')]);
    const { rows, files } = await readDump(join(work, 'veri.sql'));
    if (!rows['auth.users'] || !rows['public.profiles']) {
      throw new Error('Yedekte hiç hesap yok. Yanlış projeye bağlı olabilir: npx supabase link --project-ref <ref>');
    }
    const copied = await copyFiles(files);
    await gzip(join(work, 'sema.sql'));
    await gzip(join(work, 'veri.sql'));
    const manifest = {
      alindi: now.toISOString(),
      proje: options.yerel ? 'yerel' : (await readFile(join(REPO, 'supabase', '.temp', 'project-ref'), 'utf8')).trim(),
      surum: (await run('git', ['rev-parse', 'HEAD']).catch(() => '')).trim() || null,
      sonMigration: await lastMigration(),
      satirlar: rows,
      dosyalar: files.map((file) => `${file.bucket}/${file.name}`),
      inmeyenDosyalar: copied.missing,
    };
    await writeFile(join(work, 'yedek.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const finished = join(root, 'veri', name);
    await rm(finished, { recursive: true, force: true });
    await rename(work, finished);

    const all = await readdir(join(root, 'veri'));
    const keep = backupsToKeep(all);
    for (const old of all) {
      if (/^\d{4}-\d{2}-\d{2}T\d{4}$/.test(old) && !keep.has(old)) await rm(join(root, 'veri', old), { recursive: true });
    }

    const total = Object.values(rows).reduce((sum, count) => sum + count, 0);
    console.log(`✓ Yedek alındı: ${finished}`);
    console.log(`  ${rows['auth.users']} hesap, ${total} satır, ${copied.total} dosya (${copied.fetched} yeni indi), ${keep.size} yedek duruyor.`);
    if (copied.missing.length > 0) {
      console.error(`⚠ ${copied.missing.length} dosya indirilemedi; adları yedek.json içinde (inmeyenDosyalar).`);
      process.exitCode = 2;
    }
  } catch (error) {
    await rm(work, { recursive: true, force: true });
    throw error;
  }
}

main().catch((error) => {
  console.error(`✗ Yedek alınamadı (${new Date().toISOString()}): ${error.message}`);
  process.exitCode = 1;
});
