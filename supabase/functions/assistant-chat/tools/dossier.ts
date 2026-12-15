// What the writers know about a topic: where it sits in the syllabus, what
// the student got wrong in it, how they like to learn, and the text of the
// material kept on it — the lecturer's slides and notes are what a worksheet
// or a Feynman check should be measured against — and the notes the student
// kept on it (answers saved as notes, their own), a smaller share.
import { FileTextStore, readKept, readStoredFile } from '../../_shared/files/file-text.ts';
import { promptAttribute, sanitiseForPrompt } from '../../_shared/llm/guards.ts';
import type { CandidateTopic } from '../../daily-checkin/planner.ts';
import type { ToolContext } from './context.ts';
import { isOwnStoragePath } from '../../_shared/storage-path.ts';

const MAX_PDF_BYTES = 15 * 1024 * 1024;
const MAX_MATERIAL_FILES = 3;
const MAX_NOTES = 3;
/** The share of the material room the student's notes may take. */
const NOTES_SHARE = 1 / 3;

export interface TopicDossier {
  topics: CandidateTopic[];
  /** Syllabus place, neighbours, open mistakes and memory notes, one fact a line. */
  lines: string[];
  /** Excerpts of the topics' PDFs, each in a <material> tag; empty when there are none. */
  material: string;
  /** What the material excerpts came from, for the trace. */
  materialTitles: string[];
}

const bySyllabus = (a: CandidateTopic, b: CandidateTopic): number =>
  (a.weekNumber ?? 99) - (b.weekNumber ?? 99) || a.position - b.position || a.title.localeCompare(b.title, 'tr');

export async function topicDossier(ctx: ToolContext, topicIds: readonly string[], materialChars: number): Promise<TopicDossier> {
  const { context } = ctx.snapshot;
  const topics = topicIds
    .map((id) => context.topics.find((topic) => topic.id === id))
    .filter((topic): topic is CandidateTopic => topic !== undefined);
  const patternsByTopic = new Map<string, { id: string; title: string }[]>();
  if (topics.length > 0) {
    const { data: patRows, error: patErr } = await ctx.user
      .from('topic_patterns')
      .select('id, topic_id, title')
      .in('topic_id', topics.map((t) => t.id))
      .is('archived_at', null)
      .order('position', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(120);
    if (patErr) {
      ctx.log.info('dossier_patterns_failed', { message: patErr.message });
    } else {
      for (const row of patRows ?? []) {
        const list = patternsByTopic.get(row.topic_id) ?? [];
        list.push({ id: row.id, title: row.title });
        patternsByTopic.set(row.topic_id, list);
      }
    }
  }

  const lines: string[] = [];
  for (const topic of topics) {
    const course = context.topics.filter((row) => row.courseId === topic.courseId).sort(bySyllabus);
    const at = course.findIndex((row) => row.id === topic.id);
    const before = course.slice(Math.max(0, at - 2), at).map((row) => row.title);
    const after = course.slice(at + 1, at + 3).map((row) => row.title);
    lines.push(
      `${ctx.handles.of('K', topic.id)} | ${topic.courseName} › ${topic.title}` +
        `${topic.weekNumber === null ? '' : ` | izlencede ${topic.weekNumber}. hafta`}` +
        `${before.length ? ` | öncesinde: ${before.join(', ')}` : ''}${after.length ? ` | sonrasında: ${after.join(', ')}` : ''}`,
    );
    for (const mistake of context.openMistakes.filter((row) => row.topicId === topic.id)) {
      lines.push(`  ${ctx.handles.of('H', mistake.id)} hata defteri: ${sanitiseForPrompt(mistake.body, 300)}`);
    }
    for (const pattern of patternsByTopic.get(topic.id) ?? []) {
      lines.push(`  O${pattern.id.slice(0, 8).toLowerCase()} örüntü: ${sanitiseForPrompt(pattern.title, 160)}`);
    }
  }
  for (const note of ctx.snapshot.memories.filter((row) => row.kind === 'pedagogy' || row.kind === 'preference')) {
    lines.push(`öğrenci notu: ${sanitiseForPrompt(note.body, 200)}`);
  }

  const materialTitles: string[] = [];
  let material = '';
  if (topics.length > 0 && materialChars > 0) {
    // The topics' own files first, then their courses' course-wide ones (a past exam, the formula sheet).
    const courseIds = [...new Set(topics.map((topic) => topic.courseId))];
    const place = `topic_id.in.(${topics.map((topic) => topic.id).join(',')}),and(topic_id.is.null,course_id.in.(${courseIds.join(',')}))`;
    const [{ data, error }, notes] = await Promise.all([
      ctx.user
        .from('attachments')
        .select('id, title, kind, mime_type, storage_path, url, topic_id, task_id, size_bytes, no_handwriting, content_sha256')
        .or(place)
        .order('created_at', { ascending: false })
        .limit(30),
      // The student's notes on the topics: no reading needed, the text is the note.
      ctx.user.from('notes').select('id, title, body, topic_id').or(place).order('updated_at', { ascending: false }).limit(10),
    ]);
    if (error) ctx.log.info('dossier_attachments_failed', { message: error.message });
    if (notes.error) ctx.log.info('dossier_notes_failed', { message: notes.error.message });
    const keptNotes = [...(notes.data ?? [])]
      .filter((row) => row.body.trim().length >= 40)
      .sort((a, b) => Number(a.topic_id === null) - Number(b.topic_id === null))
      .slice(0, MAX_NOTES);
    const notesRoom = keptNotes.length > 0 ? Math.floor(materialChars * NOTES_SHARE) : 0;
    const rows = [...(data ?? [])].sort((a, b) => Number(a.topic_id === null) - Number(b.topic_id === null));
    for (const row of rows.filter((item) => item.kind === 'link' && item.url).slice(0, 5)) {
      lines.push(`bağlantı ${ctx.handles.of('E', row.id)}: ${sanitiseForPrompt(row.title, 120)} (${row.url})`);
    }
    const pdfs = rows
      .filter((row) => row.kind === 'file' && row.mime_type === 'application/pdf' && row.storage_path && (row.size_bytes ?? 0) <= MAX_PDF_BYTES)
      .slice(0, MAX_MATERIAL_FILES);
    const perFile = Math.floor((materialChars - notesRoom) / Math.max(1, pdfs.length));
    const store = new FileTextStore(ctx.service, ctx.userId);
    // Nothing is scanned here: a transcript kept from an earlier scan is used,
    // else the printed text. Scanning is the student's call ("Asistana gönder", "Tara").
    const texts = await Promise.all(
      pdfs.map(async (row) => {
        try {
          const kept = row.content_sha256 ? await readKept(store, row.content_sha256, 'application/pdf', row.no_handwriting) : null;
          if (kept) return kept.text.length >= 40 ? { row, text: kept.text, scanned: kept.method === 'ocr' } : null;
          if (!row.storage_path || !isOwnStoragePath(ctx.userId, row.storage_path)) return null; // R-04
          const { data: blob, error: downloadError } = await ctx.service.storage.from('attachments').download(row.storage_path);
          if (downloadError || !blob) return null;
          const reading = await readStoredFile(
            store,
            { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: 'application/pdf', filename: row.title },
            {
              noHandwriting: row.no_handwriting,
              allowOcr: false,
              llm: () => {
                throw new Error('no scanning in a dossier');
              },
            },
          );
          if (row.content_sha256 !== reading.sha256) {
            await ctx.service.from('attachments').update({ content_sha256: reading.sha256 }).eq('id', row.id).eq('user_id', ctx.userId);
          }
          return reading.method !== 'none' && reading.text.length >= 40 ? { row, text: reading.text, scanned: reading.method === 'ocr' } : null;
        } catch {
          return null;
        }
      }),
    );
    for (const item of texts) {
      if (!item) continue;
      materialTitles.push(item.row.title);
      material +=
        `<material handle="${ctx.handles.of('E', item.row.id)}" title="${promptAttribute(item.row.title, 120)}"${item.scanned ? ' read="taranmış"' : ''}>\n` +
        `${sanitiseForPrompt(item.text, perFile)}\n</material>\n`;
    }
    const perNote = Math.floor(notesRoom / Math.max(1, keptNotes.length));
    for (const row of keptNotes) {
      materialTitles.push(row.title);
      material +=
        `<material handle="${ctx.handles.of('N', row.id)}" title="${promptAttribute(row.title, 120)}" kind="öğrencinin notu">\n` +
        `${sanitiseForPrompt(row.body, perNote)}\n</material>\n`;
    }
  }
  return { topics, lines, material, materialTitles };
}
