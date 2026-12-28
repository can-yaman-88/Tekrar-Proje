// Every tool that only reads, called once against a live stack: the part a
// client shows its AI (structuredContent) must hold the answer itself. In
// December 2026 nine of them came back as a bare {"ok":true}, because the
// words only sat in the text block beside it.
// Skipped automatically unless TEKRAR_IT_URL, TEKRAR_IT_ANON_KEY and TEKRAR_IT_SERVICE_KEY are set.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { addDays } from '../../_shared/domain/dates.ts';
import { masCode } from '../mas/codes.ts';
import { codeOf } from '../permanent-handles.ts';
import { TOOLS } from '../tools.ts';
import { IT_ENABLED, type TestFixture, withTestUser } from './harness.ts';

const inserted = (what: string, result: { data: { id: string } | null; error: { message: string } | null }): string => {
  if (!result.data) throw new Error(`${what}: ${result.error?.message ?? 'satır yok'}`);
  return result.data.id;
};

/** One row of each kind the reading tools look for. */
async function seed(f: TestFixture) {
  const own = { user_id: f.userId };
  const course = inserted('course', await f.service.from('courses').insert({ ...own, name: 'Isı Transferi', code: 'ME 301' }).select('id').single());
  const topic = inserted('topic', await f.service.from('topics')
    .insert({ ...own, course_id: course, title: 'İletim', week_number: 1, position: 0, in_study_cycle: true }).select('id').single());
  inserted('exam', await f.service.from('exams')
    .insert({ ...own, course_id: course, title: 'Vize 1', exam_date: addDays(f.today, 20), kind: 'midterm' }).select('id').single());
  inserted('task', await f.service.from('tasks')
    .insert({ ...own, topic_id: topic, title: 'İletim kavramları', type: 'concept_note', due_date: f.today }).select('id').single());
  const note = inserted('note', await f.service.from('notes')
    .insert({ ...own, topic_id: topic, title: 'İletim notu', body: '# Fourier\n\nIsı akısı sıcaklık eğimiyle orantılıdır.' }).select('id').single());
  const project = inserted('project', await f.service.from('mas_projects').insert({ ...own, title: 'Robot kol' }).select('id').single());
  return { topic: codeOf('K', topic), note: codeOf('N', note), project: masCode('project', project) };
}

Deno.test({
  name: 'okuma araçlarının hepsi dolu cevap veriyor',
  ignore: !IT_ENABLED,
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await withTestUser(async (f) => {
      const rows = await seed(f);
      /** What each reading tool is asked. `finds: false`: nothing to find here, it must say so in words. */
      const calls: Record<string, { args: Record<string, unknown>; finds?: false }> = {
        get_state: { args: {} },
        search: { args: { query: 'iletim' } },
        read_note: { args: { note: rows.note } },
        read_file: { args: { file: 'E00000000' }, finds: false },
        read_telemetry: { args: { view: 'overview' } },
        get_quiz_result: { args: { quiz: 'Z00000000' }, finds: false },
        read_document: { args: { document: 'Z00000000' }, finds: false },
        list_mistakes: { args: {} },
        list_patterns: { args: {} },
        list_past_questions: { args: {} },
        get_topic_briefing: { args: { topic: rows.topic } },
        agent_files_list: { args: {} },
        agent_files_read: { args: { paths: ['Notlar/yok.md'] }, finds: false },
        changes_since: { args: { since: `${addDays(f.today, -1)}T00:00:00Z` } },
        list_pending_cards: { args: {} },
        list_student_answers: { args: {} },
        list_handoffs: { args: {} },
        get_board: { args: {} },
        list_cards: { args: {} },
        list_notes: { args: {} },
        list_school_updates: { args: {} },
        list_study_sessions: { args: {} },
        mas_get_state: { args: {} },
        mas_get_day: { args: { daysAhead: 0 } },
        mas_list_tasks: { args: {} },
        mas_read_project: { args: { project: rows.project } },
        mas_list_radar: { args: {} },
      };
      const readers = TOOLS.filter((def) => def.annotations.readOnlyHint === true).map((def) => def.name);
      // A new reading tool has to be added above, so it is tried too.
      assertEquals(readers.toSorted(), Object.keys(calls).toSorted());

      const empty: string[] = [];
      for (const [name, call] of Object.entries(calls)) {
        const outcome = await f.mcp.callTool(name, call.args);
        if (call.finds !== false) assertEquals(outcome.isError, false, `${name}: ${outcome.text}`);
        const words = outcome.isError
          ? (outcome.structured.error as { message?: unknown } | undefined)?.message
          : outcome.structured.text;
        if (typeof words !== 'string' || words.trim().length === 0) empty.push(name);
        else if (!outcome.isError) assertEquals(words, outcome.text, name);
      }
      assertEquals(empty, []);

      // The words are the rows, not only a heading.
      const state = await f.mcp.callTool('get_state', { sections: ['courses', 'exams'] });
      assert(String(state.structured.text).includes('Isı Transferi'));
      const note = await f.mcp.callTool('read_note', { note: rows.note });
      assert(String(note.structured.text).includes('Fourier'));
    });
  },
});

Deno.test({
  name: 'yeni hesapta kapalı gelen bölümün aracı veri değil "kapalı" cevabı veriyor, açılınca çalışıyor',
  ignore: !IT_ENABLED,
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    await withTestUser(async (f) => {
      // A new account has Dış Asistan off too: until it is opened nothing answers.
      const outside = await f.mcp.callTool('get_state', { sections: ['courses'] });
      assertEquals([outside.isError, (outside.structured.error as { details?: unknown }).details], [true, { module: 'outside_assistant' }]);
      const connected = await f.user.from('profiles').update({ hidden_modules: ['exam_analysis'] }).eq('id', f.userId);
      assertEquals(connected.error, null);

      const closed = await f.mcp.callTool('list_past_questions');
      assertEquals(closed.isError, true);
      const error = closed.structured.error as { code?: unknown; message?: unknown };
      assertEquals(error.code, 'MODULE_CLOSED');
      assert(String(error.message).includes('bölümü kapalı'), String(error.message));

      // The student opens it themselves, as Ayarlar does.
      const opened = await f.user.from('profiles').update({ hidden_modules: [] }).eq('id', f.userId);
      assertEquals(opened.error, null);
      assertEquals((await f.mcp.callTool('list_past_questions')).isError, false);

      // The study style too is the student's own to change.
      const style = await f.user.rpc('set_study_style', { p_style: 'simple' });
      assertEquals([style.error, (style.data as { style?: string } | null)?.style], [null, 'simple']);
    }, { freshAccount: true });
  },
});
