// The calendar's connection from the consent screen to the way back out, and the
// sync's own safety, against a small in-memory database and a Google that answers
// what each test says. The database answers an update the way Postgres does: with
// the row as it is AFTER the update (a verifier cleared in the update that spends
// the state would be lost here too).
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { GCAL_SCOPE } from '../_shared/contracts/gcal.contract.ts';
import { HttpError } from '../_shared/errors.ts';
import { SPENT_STATE } from '../_shared/google-oauth.ts';
import type { TypedClient } from '../_shared/supabase.ts';
import { endConnection, finishConnection, startConnection } from './connection.ts';
import { ACCESS_ENDED, createGoogleCalendarClient } from './gcal.ts';
import { runCalendarSync } from './sync.ts';

const USER = '00000000-0000-4000-8000-000000000001';
const APP = 'https://tekrar.example.edu';
const BACK = { redirectUri: `${APP}/mas`, origin: APP };
const env = { GMAIL_CLIENT_ID: 'cid.apps.googleusercontent.com', GMAIL_CLIENT_SECRET: 'secret' };

type Row = Record<string, unknown>;

/** Tables as arrays, the few filters this code uses, and the credential RPCs of the migration. */
function database(seed: { link?: Row; exams?: Row[]; courses?: Row[]; events?: Row[]; refresh?: string; gmail?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    google_calendar_links: seed.link ? [{ user_id: USER, calendar_name: 'Tekrar', sync_schedule: false, ...seed.link }] : [],
    google_calendar_events: (seed.events ?? []).map((row) => ({ user_id: USER, ...row })),
    exams: seed.exams ?? [],
    courses: seed.courses ?? [],
    topics: [],
    tasks: [],
    profiles: [{ id: USER, timezone: 'Europe/Istanbul' }],
  };
  const vault = { refresh: seed.refresh ?? null as string | null };
  const link = () => tables.google_calendar_links![0]!;

  function from(name: string) {
    const rows = tables[name] ?? (tables[name] = []);
    const tests: ((row: Row) => boolean)[] = [];
    let change: Row | 'delete' | null = null;
    let columns: string[] | null = null;
    const pick = (row: Row) => (columns ? Object.fromEntries(columns.map((column) => [column, row[column] ?? null])) : { ...row });
    const run = () => {
      const hits = rows.filter((row) => tests.every((test) => test(row)));
      if (change === 'delete') tables[name] = rows.filter((row) => !hits.includes(row));
      else if (change) for (const row of hits) Object.assign(row, change);
      return hits.map(pick);
    };
    const query = {
      select: (list: string) => ((columns = list.split(',').map((column) => column.trim())), query),
      update: (row: Row) => ((change = row), query),
      delete: () => ((change = 'delete'), query),
      upsert(row: Row, options: { onConflict: string }) {
        const keys = options.onConflict.split(',');
        const found = rows.find((existing) => keys.every((key) => existing[key] === row[key]));
        if (found) Object.assign(found, row);
        else rows.push({ calendar_name: 'Tekrar', calendar_id: null, ...row });
        return Promise.resolve({ data: null, error: null });
      },
      eq: (column: string, value: unknown) => (tests.push((row) => row[column] === value), query),
      gt: (column: string, value: string) => (tests.push((row) => String(row[column] ?? '') > value), query),
      gte: () => query,
      lte: () => query,
      in: () => query,
      is: () => query,
      or: (filter: string) => {
        const before = filter.split('syncing_until.lt.')[1]!;
        tests.push((row) => row.syncing_until == null || String(row.syncing_until) < before);
        return query;
      },
      maybeSingle: () => Promise.resolve({ data: run()[0] ?? null, error: null }),
      then: (done: (value: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: run(), error: null }).then(done),
    };
    return query;
  }

  const rpc = (name: string, args: Row) => {
    if (name === 'read_gcal_credentials') {
      return Promise.resolve({ data: { refresh_token: vault.refresh, gmail_connected: seed.gmail ?? false }, error: null });
    }
    if (name === 'set_gcal_credentials') {
      vault.refresh = String(args.p_refresh_token);
      Object.assign(link(), { calendar_id: args.p_calendar_id, calendar_name: args.p_calendar_name, connected_at: '2026-12-28T10:00:00Z', oauth_code_verifier: null });
    } else if (name === 'clear_gcal_credentials') {
      vault.refresh = null;
      if (tables.google_calendar_links![0]) Object.assign(link(), { connected_at: null });
    } else if (name === 'lose_gcal_connection') {
      vault.refresh = null;
      Object.assign(link(), { connected_at: null, last_error: args.p_error });
    }
    return Promise.resolve({ data: null, error: null });
  };

  return { service: { from, rpc } as unknown as TypedClient, tables, vault, link };
}

/** Google, answering by "METHOD path"; what it was sent is kept. */
function google(answers: Record<string, (body: string) => Response>) {
  const sent: { call: string; body: string }[] = [];
  const fetcher = ((input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const call = `${init?.method ?? 'GET'} ${url.pathname}`;
    const body = init?.body == null ? '' : String(init.body);
    sent.push({ call, body });
    const answer = answers[call];
    return Promise.resolve(answer ? answer(body) : new Response('{}', { status: 500 }));
  }) as typeof fetch;
  return { client: createGoogleCalendarClient({ apiBase: 'http://g', oauthBase: 'http://g' }, fetcher), sent };
}

const token = (extra: Row = {}) => () => Response.json({ access_token: 'at', refresh_token: 'rt-1234567890', scope: GCAL_SCOPE, ...extra });
const CALENDAR = { 'POST /calendar/v3/calendars': () => Response.json({ id: 'cal-new' }) };
const refused = (reason: string, status = 400) => () => Response.json({ error: reason, error_description: 'gizli-ayrinti' }, { status });

Deno.test('bağlanma: yalnız takvim izni istenir, PKCE ile; dönüş adresi yalnız Tekrar\'ın kendi sayfası', async () => {
  const db = database();
  const { authUrl, state } = await startConnection({ service: db.service, env, userId: USER }, BACK);
  const params = new URL(authUrl).searchParams;
  assertEquals(params.get('scope'), GCAL_SCOPE);
  // Shared client: the calendar's token must not also carry the Gmail permission.
  assertEquals(params.get('include_granted_scopes'), 'false');
  assertEquals(params.get('code_challenge_method'), 'S256');
  const row = db.link();
  assert(typeof row.oauth_code_verifier === 'string' && row.oauth_code_verifier !== params.get('code_challenge'));
  assert(!authUrl.includes(String(row.oauth_code_verifier)), 'the verifier stays on the server');
  assert(row.oauth_state_hash !== state, 'only the hash of the state is kept');

  for (const redirectUri of ['https://saldirgan.example/mas', `${APP}/baska`, `${APP}/mas?next=x`, 'http://tekrar.example.edu/mas']) {
    await assertRejects(() => startConnection({ service: db.service, env, userId: USER }, { redirectUri, origin: APP }), HttpError);
  }
});

Deno.test('dönüş: kod PKCE anahtarıyla değiştirilir ve aynı istek ikinci kez geçmez', async () => {
  const db = database();
  const g = google({ 'POST /token': token(), ...CALENDAR });
  const deps = { service: db.service, env, userId: USER, client: g.client };
  const { state } = await startConnection(deps, BACK);
  const verifier = String(db.link().oauth_code_verifier);

  await finishConnection(deps, { code: 'kod-1', state, ...BACK });
  assertEquals(new URLSearchParams(g.sent[0]!.body).get('code_verifier'), verifier);
  assertEquals(db.vault.refresh, 'rt-1234567890');
  assertEquals(db.link().calendar_id, 'cal-new');
  // The column's default is the app's first name; a calendar made now carries today's.
  assertEquals(JSON.parse(g.sent.find((one) => one.call === 'POST /calendar/v3/calendars')!.body).summary, 'Rondelet');
  assertEquals(db.link().calendar_name, 'Rondelet');

  await assertRejects(() => finishConnection(deps, { code: 'kod-1', state, ...BACK }), HttpError, 'eşleşmedi');
  assertEquals(g.sent.filter((one) => one.call === 'POST /token').length, 1, 'the second try never reaches Google');
});

Deno.test('dönüş: başarısız değişimden sonra da istek harcanmıştır; süresi dolan ya da başka istek geçmez', async () => {
  const db = database();
  const g = google({ 'POST /token': refused('invalid_grant') });
  const deps = { service: db.service, env, userId: USER, client: g.client };
  const { state } = await startConnection(deps, BACK);
  await assertRejects(() => finishConnection(deps, { code: 'kod-1', state: 'gcal:baska', ...BACK }), HttpError, 'eşleşmedi');
  await assertRejects(() => finishConnection(deps, { code: 'kod-1', state, ...BACK }), HttpError, 'yeniden dene');
  await assertRejects(() => finishConnection(deps, { code: 'kod-2', state, ...BACK }), HttpError, 'eşleşmedi');

  const late = await startConnection(deps, BACK);
  db.link().oauth_state_expires_at = '2020-01-01T00:00:00.000Z';
  await assertRejects(() => finishConnection(deps, { code: 'kod-3', state: late.state, ...BACK }), HttpError, 'süresi doldu');
  assertEquals(db.vault.refresh, null);
});

Deno.test('dönüş: takvim izni işaretlenmemişse ya da kalıcı anahtar gelmemişse bağlanmış sayılmaz', async () => {
  for (const [extra, words] of [
    [{ scope: 'https://www.googleapis.com/auth/gmail.readonly' }, 'Takvim izni verilmedi'],
    [{ refresh_token: undefined }, 'kalıcı erişim vermedi'],
  ] as const) {
    const db = database();
    const deps = { service: db.service, env, userId: USER, client: google({ 'POST /token': token(extra), ...CALENDAR }).client };
    const { state } = await startConnection(deps, BACK);
    await assertRejects(() => finishConnection(deps, { code: 'kod-1', state, ...BACK }), HttpError, words);
    assertEquals(db.vault.refresh, null);
  }
});

Deno.test('yeniden bağlanma aynı "Tekrar" takvimine döner, ikincisini açmaz', async () => {
  const db = database({ link: { calendar_id: 'cal-old', connected_at: null } });
  const g = google({ 'POST /token': token(), 'GET /calendar/v3/calendars/cal-old': () => Response.json({ id: 'cal-old' }), ...CALENDAR });
  const deps = { service: db.service, env, userId: USER, client: g.client };
  const { state } = await startConnection(deps, BACK);
  await finishConnection(deps, { code: 'kod-1', state, ...BACK });
  assertEquals(db.link().calendar_id, 'cal-old');
  assertEquals(db.link().calendar_name, 'Tekrar', 'a calendar that exists keeps the name it was made with');
  assert(!g.sent.some((one) => one.call === 'POST /calendar/v3/calendars'));
});

Deno.test('Calendar API kapalıysa bunu söyler; Google\'ın kendi metni hiçbir yere yazılmaz', async () => {
  const db = database();
  const closed = () =>
    Response.json({ error: { status: 'PERMISSION_DENIED', message: 'gizli-ayrinti', errors: [{ reason: 'accessNotConfigured' }] } }, { status: 403 });
  const deps = { service: db.service, env, userId: USER, client: google({ 'POST /token': token(), 'POST /calendar/v3/calendars': closed }).client };
  const { state } = await startConnection(deps, BACK);
  const error = await assertRejects(() => finishConnection(deps, { code: 'kod-1', state, ...BACK }), HttpError, 'Google Calendar API');
  assert(!error.message.includes('gizli-ayrinti'));
});

Deno.test('bağlantıyı kesmek Google\'daki izni de kaldırır; Gmail radarı aynı izinle yaşıyorsa dokunmaz', async () => {
  const connected = { link: { connected_at: '2026-12-01T00:00:00Z', calendar_id: 'cal-1' }, refresh: 'rt-1234567890' };
  const alone = database(connected);
  const g = google({ 'POST /revoke': () => new Response('{}') });
  assertEquals((await endConnection({ service: alone.service, env, userId: USER, client: g.client })).googleAccess, 'removed');
  assertEquals(g.sent, [{ call: 'POST /revoke', body: 'token=rt-1234567890' }]);
  assertEquals(alone.vault.refresh, null);

  // Google takes back a project's whole permission: revoking here would cut the radar too.
  const shared = database({ ...connected, gmail: true });
  const quiet = google({});
  assertEquals((await endConnection({ service: shared.service, env, userId: USER, client: quiet.client })).googleAccess, 'kept_for_gmail');
  assertEquals(quiet.sent, []);
  assertEquals(shared.vault.refresh, null);

  // Google cannot be reached: the token still leaves the Vault, and the answer does not claim more.
  const down = database(connected);
  assertEquals((await endConnection({ service: down.service, env, userId: USER, client: google({}).client })).googleAccess, 'unknown');
  assertEquals(down.vault.refresh, null);
});

const EXAM = { id: '11111111-1111-4111-8111-111111111111', course_id: 'c1', title: 'Vize', exam_date: '2027-01-10', start_time: null, duration_minutes: null, location: null, kind: 'midterm', user_id: USER };
const COURSE = { id: 'c1', name: 'Fizik', code: 'PHYS 101', user_id: USER };
const sync = (db: ReturnType<typeof database>, client: ReturnType<typeof google>['client']) =>
  runCalendarSync({ service: db.service, env, userId: USER, client, todayOverride: '2026-12-28' });

Deno.test('Google izni biten bağlantı kapanır ve nedenini söyler; her 5 dakikada yeniden denenmez', async () => {
  const db = database({ link: { connected_at: '2026-12-01T00:00:00Z', calendar_id: 'cal-1' }, refresh: 'rt-1234567890' });
  const result = await sync(db, google({ 'POST /token': refused('invalid_grant') }).client);
  assertEquals([result.synced, result.error], [false, ACCESS_ENDED]);
  assertEquals([db.link().connected_at, db.link().last_error, db.link().calendar_id], [null, ACCESS_ENDED, 'cal-1']);

  // A refusal that passes (Google is down) keeps the connection.
  const later = database({ link: { connected_at: '2026-12-01T00:00:00Z', calendar_id: 'cal-1' }, refresh: 'rt-1234567890' });
  await sync(later, google({ 'POST /token': refused('internal_failure', 503) }).client);
  assertEquals(later.link().connected_at, '2026-12-01T00:00:00Z');
  assertEquals(later.link().last_error, 'Google oturumu yenilenemedi (Google 503: internal_failure).');
});

Deno.test('Google\'da silinen takvim yeniden açılınca etkinlikler de yeniden yazılır', async () => {
  const db = database({ link: { connected_at: 'x', calendar_id: 'cal-gone' }, refresh: 'rt-1234567890', exams: [EXAM], courses: [COURSE] });
  const answers = {
    'POST /token': token(),
    'GET /calendar/v3/calendars/cal-1': () => Response.json({ id: 'cal-1' }),
    'POST /calendar/v3/calendars/cal-1/events': () => Response.json({ id: 'evt-1' }),
    'GET /calendar/v3/calendars/cal-1/events': () => Response.json({ items: [] }),
    'GET /calendar/v3/calendars/cal-gone': () => new Response('{}', { status: 404 }),
    'POST /calendar/v3/calendars': () => Response.json({ id: 'cal-new' }),
    'GET /calendar/v3/calendars/cal-new/events': () => Response.json({ items: [] }),
    'POST /calendar/v3/calendars/cal-new/events': () => Response.json({ id: 'evt-2' }),
  };
  // Written once into cal-1, unchanged the second time.
  db.link().calendar_id = 'cal-1';
  assertEquals((await sync(db, google(answers).client)).created, 1);
  assertEquals((await sync(db, google(answers).client)).unchanged, 1);
  // The student deletes it at Google: the new one is filled, not left empty.
  db.link().calendar_id = 'cal-gone';
  const result = await sync(db, google(answers).client);
  assertEquals([result.created, result.unchanged, db.link().calendar_id], [1, 0, 'cal-new']);
});

Deno.test('aynı anda iki eşitleme olmaz; okunamayan liste boş sayılmaz (etkinlik iki kez yazılmaz)', async () => {
  const seed = { link: { connected_at: 'x', calendar_id: 'cal-1' }, refresh: 'rt-1234567890', exams: [EXAM], courses: [COURSE] };
  const busy = database(seed);
  busy.link().syncing_until = new Date(Date.now() + 60_000).toISOString();
  const quiet = google({});
  assertEquals((await sync(busy, quiet.client)).error, 'Eşitleme şu an sürüyor. Birazdan biter.');
  assertEquals(quiet.sent, []);

  // One that died long ago does not hold the next.
  const stale = database(seed);
  stale.link().syncing_until = '2020-01-01T00:00:00.000Z';
  const unreadable = google({
    'POST /token': token(),
    'GET /calendar/v3/calendars/cal-1': () => Response.json({ id: 'cal-1' }),
    'GET /calendar/v3/calendars/cal-1/events': () => new Response('{}', { status: 503 }),
  });
  assertEquals((await sync(stale, unreadable.client)).synced, false);
  assert(!unreadable.sent.some((one) => one.call.endsWith('/events') && one.call.startsWith('POST')));
  assertEquals(stale.link().syncing_until, null, 'released even when it failed');
});

Deno.test('Gmail de aynı kuralla harcar: PKCE anahtarı harcanan satırla birlikte silinmez', async () => {
  assert(!('oauth_code_verifier' in SPENT_STATE));
  const source = await Deno.readTextFile(new URL('../mas-gmail-radar/index.ts', import.meta.url));
  assert(source.includes('.update(SPENT_STATE)'));
});
