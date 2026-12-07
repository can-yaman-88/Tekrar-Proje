import { assert, assertEquals } from 'jsr:@std/assert@1';
import { listedTool, toolByName, TOOLS } from './tools.ts';
import {
  formatLogResult,
  formatSessionLine,
  formatSessionSubject,
  localDateTimeToUtc,
  localPartsIn,
  mapLogStudyTimeError,
  resolveStudyStart,
} from './tools-study-time.ts';

async function mcpSources(dir: URL): Promise<{ path: string; text: string }[]> {
  const out: { path: string; text: string }[] = [];
  for await (const entry of Deno.readDir(dir)) {
    const url = new URL(entry.name + (entry.isDirectory ? '/' : ''), dir);
    if (entry.isDirectory) out.push(...(await mcpSources(url)));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      out.push({ path: url.pathname.split('/mcp-server/')[1] ?? url.pathname, text: await Deno.readTextFile(url) });
    }
  }
  return out;
}

/** Finds any `.from('focus_sessions'|'task_sessions')` followed in the same statement by delete/update/upsert. */
function studySessionMutations(text: string): string[] {
  const hits: string[] = [];
  for (const match of text.matchAll(/\.from\(\s*['"`](focus_sessions|task_sessions)['"`]\s*\)/g)) {
    const start = (match.index ?? 0) + match[0].length;
    const end = text.indexOf(';', start);
    const chain = text.slice(start, end === -1 ? undefined : end);
    const mut = chain.match(/\.(delete|update|upsert)\s*\(/);
    if (mut) hits.push(`from('${match[1]}')...${mut[1]}(`);
  }
  return hits;
}

Deno.test('study time tools are registered with the right read/write flags and schemas', () => {
  const listDef = toolByName('list_study_sessions');
  const logDef = toolByName('log_study_time');
  const editDef = toolByName('edit_study_session');
  assert(listDef && TOOLS.includes(listDef));
  assert(logDef && TOOLS.includes(logDef));
  assert(editDef && TOOLS.includes(editDef));

  assertEquals(listDef.writes, false);
  assertEquals(listDef.annotations.readOnlyHint, true);
  assertEquals(listDef.annotations.idempotentHint, true);

  assertEquals(logDef.writes, true);
  assertEquals(logDef.annotations.readOnlyHint, false);
  assertEquals(logDef.annotations.destructiveHint, false);
  assertEquals(logDef.annotations.idempotentHint, true);

  assertEquals(editDef.writes, true);
  assertEquals(editDef.annotations.readOnlyHint, false);
  assertEquals(editDef.annotations.destructiveHint, false);

  assertEquals(listedTool(listDef).inputSchema.type, 'object');
  assertEquals(listedTool(logDef).inputSchema.type, 'object');
  assertEquals(listedTool(editDef).inputSchema.type, 'object');

  assert(listDef.input.safeParse({}).success);
  assert(listDef.input.safeParse({ days: 400, source: 'entry', limit: 200, offset: 50, course: 'D1' }).success);
  assertEquals(listDef.input.safeParse({ days: 401 }).success, false);
  assertEquals(listDef.input.safeParse({ source: 'manual' }).success, false);

  assert(logDef.input.safeParse({ minutes: 45, daysAhead: 0 }).success);
  assert(logDef.input.safeParse({ minutes: 90, daysAhead: -3, start: '14:30', task: 'T4' }).success);
  assertEquals(logDef.input.safeParse({ minutes: 0, daysAhead: 0 }).success, false);
  assertEquals(logDef.input.safeParse({ minutes: 721, daysAhead: 0 }).success, false);
  assertEquals(logDef.input.safeParse({ minutes: 30, daysAhead: 1 }).success, false);
  assertEquals(logDef.input.safeParse({ minutes: 30, daysAhead: -401 }).success, false);
  assertEquals(logDef.input.safeParse({ minutes: 30, daysAhead: 0, start: '25:00' }).success, false);

  assert(editDef.input.safeParse({ session: 'fs:1a2b3c4d', minutes: 60, note: 'Gerçek süre' }).success);
  assert(editDef.input.safeParse({ session: 'ts:1a2b3c4d', task: 'T1a2b3c4d', start: '11:15' }).success);
  assertEquals(editDef.input.safeParse({ session: 'fs:1a2b3c4d', minutes: 0 }).success, false);
  assertEquals(editDef.input.safeParse({ session: 'fs:1a2b3c4d', minutes: 721 }).success, false);
});

Deno.test('no non-test file in mcp-server directly deletes, updates or upserts focus_sessions or task_sessions (edits go via audited RPC)', async () => {
  const files = await mcpSources(new URL('./', import.meta.url));
  assert(files.some((file) => file.path === 'tools-study-time.ts'));
  const offences = files.flatMap((file) => studySessionMutations(file.text).map((hit) => `${file.path}: ${hit}`));
  assertEquals(offences, []);

  // Sanity check that the guard catches mutations and allows reads.
  assertEquals(studySessionMutations(`await user.from('focus_sessions').delete().eq('id', id);`), [`from('focus_sessions')...delete(`]);
  assertEquals(studySessionMutations(`await user.from('task_sessions').update({ minutes: 1 }).eq('id', id);`), [`from('task_sessions')...update(`]);
  assertEquals(studySessionMutations(`await user.from('focus_sessions').upsert(row);`), [`from('focus_sessions')...upsert(`]);
  assertEquals(studySessionMutations(`await user.from('focus_sessions').select('id').eq('user_id', uid);`), []);
});

Deno.test('localDateTimeToUtc and localPartsIn handle fixed zones, fractional zones and DST transitions', () => {
  // Europe/Istanbul (UTC+3)
  assertEquals(localDateTimeToUtc('2026-12-04', '14:30', 'Europe/Istanbul').toISOString(), '2026-12-04T11:30:00.000Z');
  assertEquals(localDateTimeToUtc('2026-12-04', '00:30', 'Europe/Istanbul').toISOString(), '2026-12-03T21:30:00.000Z');
  assertEquals(localPartsIn('2026-12-03T21:30:00.000Z', 'Europe/Istanbul'), { date: '2026-12-04', time: '00:30' });

  // America/New_York: EST (UTC-5) in winter, EDT (UTC-4) in summer
  assertEquals(localDateTimeToUtc('2026-01-15', '09:00', 'America/New_York').toISOString(), '2026-01-15T14:00:00.000Z');
  assertEquals(localDateTimeToUtc('2026-07-15', '09:00', 'America/New_York').toISOString(), '2026-07-15T13:00:00.000Z');

  // America/New_York spring forward (2026-03-08: 01:59 EST → 03:00 EDT)
  assertEquals(localDateTimeToUtc('2026-03-08', '01:30', 'America/New_York').toISOString(), '2026-03-08T06:30:00.000Z');
  assertEquals(localDateTimeToUtc('2026-03-08', '03:30', 'America/New_York').toISOString(), '2026-03-08T07:30:00.000Z');
  // Non-existent 02:30 lands at 03:30 EDT rather than stepping backwards
  assertEquals(localDateTimeToUtc('2026-03-08', '02:30', 'America/New_York').toISOString(), '2026-03-08T07:30:00.000Z');

  // America/New_York fall back (2026-11-01: 01:59 EDT → 01:00 EST)
  assertEquals(localDateTimeToUtc('2026-11-01', '00:30', 'America/New_York').toISOString(), '2026-11-01T04:30:00.000Z');
  assertEquals(localDateTimeToUtc('2026-11-01', '02:30', 'America/New_York').toISOString(), '2026-11-01T07:30:00.000Z');
  const ambiguous = localDateTimeToUtc('2026-11-01', '01:30', 'America/New_York');
  assertEquals(localPartsIn(ambiguous, 'America/New_York'), { date: '2026-11-01', time: '01:30' });

  // Europe/Berlin spring forward (2026-03-29: 01:59 CET → 03:00 CEST)
  assertEquals(localDateTimeToUtc('2026-03-29', '01:30', 'Europe/Berlin').toISOString(), '2026-03-29T00:30:00.000Z');
  assertEquals(localDateTimeToUtc('2026-03-29', '03:30', 'Europe/Berlin').toISOString(), '2026-03-29T01:30:00.000Z');

  // Fractional offset (UTC+5:45) and unknown timezone fallback to UTC
  assertEquals(localDateTimeToUtc('2026-12-04', '14:30', 'Asia/Kathmandu').toISOString(), '2026-12-04T08:45:00.000Z');
  assertEquals(localDateTimeToUtc('2026-12-04', '14:30', 'Bilinmeyen/Bolge').toISOString(), '2026-12-04T14:30:00.000Z');
});

Deno.test('resolveStudyStart requires start for past days and ends now when omitted for today', () => {
  const missing = resolveStudyStart({ today: '2026-12-04', daysAhead: -1, minutes: 30, timeZone: 'Europe/Istanbul' });
  assert('error' in missing);

  const todayNow = resolveStudyStart({
    today: '2026-12-04',
    daysAhead: 0,
    minutes: 45,
    timeZone: 'Europe/Istanbul',
    now: new Date('2026-12-04T11:30:42.500Z'),
  });
  assert(!('error' in todayNow));
  assertEquals(todayNow.endedAt.toISOString(), '2026-12-04T11:30:00.000Z');
  assertEquals(todayNow.startedAt.toISOString(), '2026-12-04T10:45:00.000Z');

  const past = resolveStudyStart({
    today: '2026-12-04',
    daysAhead: -2,
    minutes: 60,
    start: '18:00',
    timeZone: 'Europe/Istanbul',
  });
  assert(!('error' in past));
  assertEquals(past.startedAt.toISOString(), '2026-12-02T15:00:00.000Z');
  assertEquals(past.endedAt.toISOString(), '2026-12-02T16:00:00.000Z');
});

Deno.test('mapLogStudyTimeError turns SQLSTATE errors into short Turkish messages', () => {
  assert(mapLogStudyTimeError({ code: '22023', message: 'minutes must be between 1 and 720' })?.includes('720'));
  assert(mapLogStudyTimeError({ code: '22023', message: 'the stretch must have ended by now and started within the last 400 days' })?.includes('400'));
  assert(mapLogStudyTimeError({ code: '22023', message: 'a group task carries no time of its own' })?.includes('Grup'));
  assert(mapLogStudyTimeError({ code: '22023', message: 'the task is not in that topic or course' })?.includes('görev'));
  assert(mapLogStudyTimeError({ code: '22023', message: 'the topic is not in that course' })?.includes('konu'));
  assertEquals(mapLogStudyTimeError({ code: 'P0002', message: 'course not found' }), 'Bu ders bulunamadı.');
  assertEquals(mapLogStudyTimeError({ code: 'P0002', message: 'other' }), 'Bu ders/konu/görev bulunamadı.');
  assertEquals(mapLogStudyTimeError({ code: '54000', message: 'too many entries today' }), 'Bugün çok fazla kayıt girildi.');
  assertEquals(mapLogStudyTimeError({ code: '99999', message: 'unexpected' }), null);
});

Deno.test('session lines and log results format handles, sources, Konu geneli and Konu dışı', () => {
  const full = {
    courseHandle: 'D3',
    courseLabel: 'Termo',
    topicHandle: 'K12',
    topicTitle: 'Çevrimler',
    taskHandle: 'T40',
    taskTitle: 'Ödev',
  };
  assertEquals(formatSessionSubject(full), '[D3] Termo › [K12] Çevrimler › [T40] Ödev');
  assertEquals(
    formatSessionSubject({ courseHandle: 'D3', courseLabel: 'Termo', topicHandle: null, topicTitle: null, taskHandle: null, taskTitle: null }),
    '[D3] Termo › Konu geneli',
  );
  assertEquals(
    formatSessionSubject({ courseHandle: null, courseLabel: null, topicHandle: null, topicTitle: null, taskHandle: null, taskTitle: null }),
    'Konu dışı',
  );

  assertEquals(
    formatSessionLine({
      startedAt: '2026-12-04T07:15:00Z',
      endedAt: '2026-12-04T08:00:00Z',
      minutes: 45,
      source: 'stopwatch',
      timeZone: 'Europe/Istanbul',
      subject: full,
    }),
    '2026-12-04 10:15–11:00 | 45 dk | Kronometre | [D3] Termo › [K12] Çevrimler › [T40] Ödev',
  );

  assertEquals(
    formatLogResult({
      duplicate: false,
      startedAt: '2026-12-04T11:00:00Z',
      minutes: 30,
      timeZone: 'Europe/Istanbul',
      subject: { courseHandle: null, courseLabel: null, topicHandle: null, topicTitle: null, taskHandle: null, taskTitle: null },
    }),
    'Kaydedildi: 2026-12-04 14:00–14:30 · 30 dk · Konu dışı',
  );
  assertEquals(
    formatLogResult({
      duplicate: true,
      startedAt: '2026-12-04T11:00:00Z',
      minutes: 30,
      timeZone: 'Europe/Istanbul',
      subject: { courseHandle: 'D3', courseLabel: 'Termo', topicHandle: null, topicTitle: null, taskHandle: null, taskTitle: null },
    }),
    'Zaten kayıtlıydı: 2026-12-04 14:00–14:30 · 30 dk · [D3] Termo › Konu geneli',
  );
});
