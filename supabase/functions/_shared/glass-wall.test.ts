// The glass wall between the study side and MAS, checked on the source.
//
//   · The study functions (weekly plan, check-in, assistant, Okul radarı) see MAS only
//     through _shared/mas-load.ts, and that file only selects. They never
//     name a MAS table or a MAS RPC themselves — nor the MAS place of a
//     library file or a note (mas_project_id / mas_page_id): a project's
//     files and notes have no course or topic, so the study side never comes
//     upon them. The one exception is the filter that keeps a project's notes
//     out of a list of every note, `.is('mas_project_id', null)`: it looks
//     away from MAS, never at it.
//   · The MAS functions (mas-gmail-radar, mas-manage) may read study tables
//     to show the day's load — every such query starts with a select — and
//     call no RPC but their own Gmail ones. They never import study code.
//   · The MCP server holds both sides: its MAS tools (mcp-server/mas/) are
//     held to the MAS functions' rules — study tables only selected, only
//     MAS's own RPCs (and write_note_body for a project's notes), no study
//     code imported — and the rest of mcp-server to the study side's.
//
// Row level security cannot draw this line (it is the same student on both
// sides), so the build does: a write across the wall fails this test.
import { assertEquals } from 'jsr:@std/assert@1';

const FUNCTIONS = new URL('../', import.meta.url);
const STUDY_FUNCTIONS = ['daily-checkin', 'generate-weekly-plan', 'assistant-chat', 'lms-sync', 'note-coach', 'mcp-server', 'agent-sync', 'google-calendar-sync'];
const MAS_FUNCTIONS = ['mas-gmail-radar', 'mas-manage', 'mcp-server/mas'];
/** Folders inside a study function that belong to the MAS side. */
const MAS_INSIDE_STUDY = ['mcp-server/mas/'];
const STUDY_TABLES = ['tasks', 'courses', 'topics', 'exams', 'topic_mistakes', 'exam_topics', 'daily_logs', 'task_sessions'];
const MAS_RPCS = [
  'convert_radar_to_mas_task',
  'dismiss_radar_alert',
  'set_gmail_client',
  'set_gmail_credentials',
  'read_gmail_credentials',
  'clear_gmail_credentials',
  'save_monthly_goal_plan',
  'distribute_milestone_to_tasks',
  'freeze_mas_project',
  'thaw_mas_project',
  'ensure_mas_routine_tasks',
  'close_mas_day',
  'reopen_mas_day',
  'revert_mas_change_set',
];
/** A library file's or a note's place in a MAS project: the study side never looks for it. */
const MAS_FILE_COLUMNS = /\bmas_(project|page)_id\b/;
/** …but may keep a project's rows out of a list: `.is('mas_project_id', null)`, nothing else. */
const KEEP_MAS_OUT = /\.is\(\s*['"`]mas_project_id['"`]\s*,\s*null\s*\)/g;
/** The only RPCs a MAS function may call itself. */
const MAS_FUNCTION_RPCS = new Set(['read_gmail_credentials', 'set_gmail_credentials']);
/** The MCP server's MAS tools act for the student: MAS's own RPCs, and the one that keeps a note's versions. */
const MCP_MAS_RPCS = new Set([...MAS_RPCS.filter((rpc) => !/gmail/.test(rpc)), 'write_note_body']);

async function sources(dir: URL): Promise<{ path: string; text: string }[]> {
  const out: { path: string; text: string }[] = [];
  for await (const entry of Deno.readDir(dir)) {
    const url = new URL(entry.name + (entry.isDirectory ? '/' : ''), dir);
    if (entry.isDirectory) out.push(...(await sources(url)));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      out.push({ path: url.pathname.split('/functions/')[1] ?? url.pathname, text: await Deno.readTextFile(url) });
    }
  }
  return out;
}

/** Every `.from('table')` and what follows it, up to the end of the statement. */
function fromCalls(text: string): { table: string; chain: string }[] {
  const calls: { table: string; chain: string }[] = [];
  for (const match of text.matchAll(/\.from\(\s*['"`]([a-z_]+)['"`]\s*\)/g)) {
    const start = (match.index ?? 0) + match[0].length;
    const end = text.indexOf(';', start);
    calls.push({ table: match[1]!, chain: text.slice(start, end === -1 ? undefined : end) });
  }
  return calls;
}

const rpcNames = (text: string): string[] => [...text.matchAll(/\.rpc\(\s*['"`]([a-z_]+)['"`]/g)].map((match) => match[1]!);
const startsWithSelect = (chain: string): boolean => /^\s*\.select\(/.test(chain);

Deno.test('cam duvar: akademik fonksiyonlar MAS tablolarını ve RPC\'lerini kendileri anmaz', async () => {
  const offences: string[] = [];
  for (const fn of STUDY_FUNCTIONS) {
    for (const file of await sources(new URL(`${fn}/`, FUNCTIONS))) {
      if (MAS_INSIDE_STUDY.some((folder) => file.path.startsWith(folder))) continue;
      for (const call of fromCalls(file.text)) if (call.table.startsWith('mas_')) offences.push(`${file.path}: from('${call.table}')`);
      for (const rpc of rpcNames(file.text)) if (MAS_RPCS.includes(rpc)) offences.push(`${file.path}: rpc('${rpc}')`);
      if (/from\s+['"](\.\.\/)+mas-/.test(file.text)) offences.push(`${file.path}: imports a MAS function`);
      if (MAS_FILE_COLUMNS.test(file.text.replace(KEEP_MAS_OUT, ''))) offences.push(`${file.path}: names a project file's or note's MAS place`);
    }
  }
  assertEquals(offences, []);
});

Deno.test('cam duvar: akademik tarafın MAS penceresi (mas-load.ts) yalnızca okur', async () => {
  const text = await Deno.readTextFile(new URL('_shared/mas-load.ts', FUNCTIONS));
  const calls = fromCalls(text);
  assertEquals(calls.length > 0, true);
  assertEquals(calls.filter((call) => !call.table.startsWith('mas_') || !startsWithSelect(call.chain)), []);
  assertEquals(rpcNames(text), []);
  assertEquals(/\.(insert|update|upsert|delete)\(/.test(text), false);
});

Deno.test('cam duvar: MAS fonksiyonları akademik tablolara yazamaz, akademik RPC çağıramaz', async () => {
  const offences: string[] = [];
  for (const fn of MAS_FUNCTIONS) {
    for (const file of await sources(new URL(`${fn}/`, FUNCTIONS))) {
      for (const call of fromCalls(file.text)) {
        if (STUDY_TABLES.includes(call.table) && !startsWithSelect(call.chain)) {
          offences.push(`${file.path}: from('${call.table}') without a select first`);
        }
        if (STUDY_TABLES.includes(call.table) && /\.(insert|update|upsert|delete)\(/.test(call.chain)) {
          offences.push(`${file.path}: writes ${call.table}`);
        }
      }
      const allowed = fn === 'mcp-server/mas' ? MCP_MAS_RPCS : MAS_FUNCTION_RPCS;
      for (const rpc of rpcNames(file.text)) if (!allowed.has(rpc)) offences.push(`${file.path}: rpc('${rpc}')`);
      if (/from\s+['"](\.\.\/)+(daily-checkin|generate-weekly-plan|assistant-chat|lms-sync|note-coach)\//.test(file.text)) {
        offences.push(`${file.path}: imports study code`);
      }
    }
  }
  assertEquals(offences, []);
});

Deno.test('cam duvar: MCP sunucusunun MAS araçları MAS tarafında durur', async () => {
  const files = await sources(new URL('mcp-server/mas/', FUNCTIONS));
  assertEquals(files.length > 0, true);
  // They do reach MAS (the student asked for it) …
  assertEquals(files.some((file) => fromCalls(file.text).some((call) => call.table.startsWith('mas_'))), true);
  // … and the study side of the server only through them: no other mcp-server file names a MAS table.
  const outside = (await sources(new URL('mcp-server/', FUNCTIONS))).filter((file) => !file.path.startsWith('mcp-server/mas/'));
  assertEquals(outside.flatMap((file) => fromCalls(file.text).filter((call) => call.table.startsWith('mas_')).map((call) => `${file.path}: ${call.table}`)), []);
});

Deno.test('cam duvar denetçisi gerçekten yakalar', () => {
  const written = fromCalls(`await user.from('tasks').update({ status: 'completed' }).eq('id', id);`);
  assertEquals(startsWithSelect(written[0]!.chain), false);
  const read = fromCalls(`const { data } = await user\n  .from('tasks')\n  .select('id')\n  .eq('status', 'pending');`);
  assertEquals(startsWithSelect(read[0]!.chain), true);
  assertEquals(rpcNames(`await service.rpc('set_task_status', {})`), ['set_task_status']);
  // Keeping a project's notes out is allowed; reading or writing their MAS place is not.
  assertEquals(MAS_FILE_COLUMNS.test(`query.is('mas_project_id', null)`.replace(KEEP_MAS_OUT, '')), false);
  assertEquals(MAS_FILE_COLUMNS.test(`query.select('id, mas_project_id')`.replace(KEEP_MAS_OUT, '')), true);
  assertEquals(MAS_FILE_COLUMNS.test(`query.eq('mas_project_id', id)`.replace(KEEP_MAS_OUT, '')), true);
});
