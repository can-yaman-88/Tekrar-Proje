import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cronLines } from './cron.mjs';
import { restoreLines } from './geri-yukle.mjs';
import { backupsToKeep, copyHeader, copyValue, insideFolder, keyHeaders } from './ortak.mjs';

test('a COPY line names its table and columns, any other line nothing', () => {
  assert.deepEqual(copyHeader('COPY "public"."tasks" ("id", "title") FROM stdin;'), { schema: 'public', table: 'tasks', columns: ['id', 'title'] });
  assert.equal(copyHeader('SELECT 1;'), null);
});

test('a COPY field is read as the value it stands for', () => {
  assert.equal(copyValue('\\N'), null);
  assert.equal(copyValue('bir\\tiki\\\\üç'), 'bir\tiki\\üç');
});

test('two weeks of nights stay, then one a week, and nothing else is touched', () => {
  const names = Array.from({ length: 100 }, (_, day) => `${new Date(Date.UTC(2026, 11, 27 - day)).toISOString().slice(0, 10)}T0030`);
  const keep = backupsToKeep([...names, 'baska-klasor', '2026-12-27T0030.yarim']);
  for (const name of names.slice(0, 14)) assert(keep.has(name), name);
  // 27 December 2026 is a Sunday: the eight weeks before it keep their Sundays.
  assert.deepEqual([...keep].filter((name) => !names.slice(0, 14).includes(name)).sort().reverse(), [
    '2026-12-13T0030', '2026-12-06T0030', '2026-11-29T0030', '2026-11-22T0030', '2026-11-15T0030', '2026-11-08T0030',
  ]);
  assert(!keep.has('baska-klasor'));
});

test('a file name cannot leave its folder', () => {
  assert.equal(insideFolder('/y/dosyalar', 'attachments', 'u1/ders notu.pdf'), '/y/dosyalar/attachments/u1/ders notu.pdf');
  assert.throws(() => insideFolder('/y/dosyalar', 'attachments', '../../../etc/passwd'));
});

test('an old service key travels as a token too, a new one only as a key', () => {
  assert.deepEqual(keyHeaders('eyJx'), { apikey: 'eyJx', Authorization: 'Bearer eyJx' });
  assert.deepEqual(keyHeaders('sb_secret_x'), { apikey: 'sb_secret_x' });
});

test('a restore takes the rows of Tekrar and leaves the server\'s own', async () => {
  const dump = [
    'SET session_replication_role = replica;',
    'COPY "auth"."sessions" ("id") FROM stdin;', 's1', '\\.',
    'COPY "auth"."users" ("id", "yeni_alan", "email") FROM stdin;', 'u1\tx\ta@b.c', '\\.',
    'COPY "cron"."job" ("jobid") FROM stdin;', '1', '\\.',
    'COPY "public"."tasks" ("id", "title") FROM stdin;', 't1\tİletim\\nnotu', '\\.',
    'COPY "public"."kalkan_tablo" ("id") FROM stdin;', '1', '\\.',
    'SELECT pg_catalog.setval(\'"public"."x_seq"\', 4, true);',
    'SELECT pg_catalog.setval(\'"cron"."jobid_seq"\', 4, true);',
  ];
  const here = new Map([['auth.users', new Set(['id', 'email'])], ['auth.sessions', new Set(['id'])], ['public.tasks', new Set(['id', 'title'])]]);
  const dropped = new Set();
  let out = '';
  for await (const line of restoreLines(dump, here, dropped)) out += line;
  assert.equal(out, [
    'COPY "auth"."users" ("id", "email") FROM stdin;', 'u1\ta@b.c', '\\.',
    'COPY "public"."tasks" ("id", "title") FROM stdin;', 't1\tİletim\\nnotu', '\\.',
    'SELECT pg_catalog.setval(\'"public"."x_seq"\', 4, true);', '',
  ].join('\n'));
  assert.deepEqual([...dropped], ['auth.users.yeni_alan', 'public.kalkan_tablo']);
});

test('the nightly line is added once, renewed, and taken out without touching the others', () => {
  const job = { minute: 30, hour: 3, repo: '/var/www/tekrar-web', node: '/usr/bin/node', path: '/usr/bin:/bin', root: '/home/a/tekrar-yedek' };
  const first = cronLines('0 5 * * * /bin/baska-is\n', job);
  assert.equal(first.split('\n').length, 3);
  assert(first.startsWith('0 5 * * * /bin/baska-is\n30 3 * * * cd \'/var/www/tekrar-web\' && '));
  assert.equal(cronLines(first, { ...job, hour: 4 }).match(/tekrar-yedek$/gm).length, 1);
  assert.equal(cronLines(first, null), '0 5 * * * /bin/baska-is\n');
  assert.equal(cronLines('', null), '');
});
