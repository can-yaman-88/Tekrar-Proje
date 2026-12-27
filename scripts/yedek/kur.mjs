#!/usr/bin/env node
// Her gece yedek alınması için bu kullanıcının crontab'ına tek satır ekler
// (varsa yeniler, başka satıra dokunmaz) ve ilk yedeği hemen alır.
//
//   npm run yedek:kur                    → her gece 03.30
//   npm run yedek:kur -- --saat 04:15
//   npm run yedek:kur -- --kaldir        → satırı çıkarır, yedekler durur
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cronLines } from './cron.mjs';
import { defaultRoot, readArgs, REPO } from './ortak.mjs';

const { options } = readArgs(process.argv.slice(2), ['saat', 'klasor']);
const root = options.klasor ?? defaultRoot();
const time = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(options.saat ?? '03:30');
if (!time) {
  console.error('✗ Saati SS:DD biçiminde yaz, örneğin --saat 04:15');
  process.exit(1);
}

const crontab = (args, input) => spawnSync('crontab', args, { input, encoding: 'utf8' });
const current = crontab(['-l']);
if (current.error) {
  console.error('✗ Bu makinede crontab yok. Debian/Ubuntu: sudo apt install cron');
  process.exit(1);
}
const lines = cronLines(current.status === 0 ? current.stdout : '', options.kaldir ? null : {
  minute: Number(time[2]),
  hour: Number(time[1]),
  repo: REPO.replace(/\/$/, ''),
  node: process.execPath,
  // cron starts with a bare PATH: docker and npx have to be found.
  path: [dirname(process.execPath), '/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin'].join(':'),
  root,
});
const written = crontab(['-'], lines);
if (written.status !== 0) {
  console.error(`✗ Zamanlayıcı yazılamadı: ${written.stderr.trim()}`);
  process.exit(1);
}
if (options.kaldir) {
  console.log('✓ Gece yedeği kaldırıldı. Eski yedekler duruyor.');
  process.exit(0);
}
mkdirSync(root, { recursive: true, mode: 0o700 });
console.log(`✓ Her gece ${time[1].padStart(2, '0')}.${time[2]} yedek alınacak (sunucunun saatiyle). Klasör: ${root}`);
console.log('→ İlk yedek şimdi alınıyor…');
const first = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'al.mjs'), '--klasor', root], { stdio: 'inherit' });
process.exit(first.status ?? 1);
