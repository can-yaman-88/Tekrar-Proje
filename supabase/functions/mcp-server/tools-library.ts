// The student's flashcards and notes, kept in order by an outside AI: what the
// Kartlar and Notlar screens can do by hand. Everything goes through the
// student's own client, so row security holds, and a note's body is written
// with write_note_body, so its earlier text stays under "Sürümler".
//
// A MAS project's notes are the project's: the study side neither lists nor
// changes them (the glass wall).
import { z } from 'zod';
import { HttpError } from '../_shared/errors.ts';
import { sanitiseForPrompt } from '../_shared/llm/guards.ts';
import { basePlan, handle, handles, tool, type ToolDef } from './tool-def.ts';
import type { CallScope } from './run.ts';

const dbError = (operation: string, cause: unknown) => new HttpError('internal', `Database error during ${operation}.`, { cause });

/** Words safe inside a PostgREST pattern: its separators and wildcards are taken out. */
export const searchWords = (text: string): string => text.replace(/[%_*,()"'\\:]/g, ' ').replace(/\s+/g, ' ').trim();

const oneLine = (text: string, max: number): string => {
  const flat = sanitiseForPrompt(text, max + 40).replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** Handles of one kind turned into ids; the ones this conversation does not know are said back. */
function idsOf(scope: CallScope, values: readonly string[] | undefined, prefix: 'C' | 'N') {
  const known: string[] = [];
  const unknown: string[] = [];
  for (const value of values ?? []) {
    const id = scope.ctx.handles.idOf(value, prefix);
    if (id === null) unknown.push(value);
    else if (!known.includes(id)) known.push(id);
  }
  return { ids: known, unknown };
}

const unknownLine = (unknown: readonly string[], how: string): string[] =>
  unknown.length > 0 ? [`Tanınmayan: ${unknown.join(', ')} — tutamacı ${how} ile al.`] : [];

/** Rows named in two opposite lists are refused before anything is written. */
export function overlapOf(...lists: readonly (readonly string[])[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const list of lists) {
    for (const id of new Set(list)) {
      if (seen.has(id)) twice.add(id);
      seen.add(id);
    }
  }
  return [...twice];
}

// ---------------------------------------------------------------------------
// Flashcards
// ---------------------------------------------------------------------------
const CARD_STATUS_WORD: Record<string, string> = { active: 'etkin', suspended: 'askıda', draft: 'taslak' };

const listCards = tool({
  name: 'list_cards',
  description:
    'List the student\'s flashcards (Kartlar) with their handles (C…): by topic or course, by status, by words, the most ' +
    'forgotten first. Use it to find the cards manage_cards works on.',
  input: z.object({
    topic: handle('Topic (K…) to narrow to.').optional(),
    course: handle('Course (D…) to narrow to.').optional(),
    status: z.enum(['active', 'suspended', 'draft', 'all']).default('active'),
    query: z.string().max(100).optional().describe('Words to look for on the front or back.'),
    limit: z.number().int().min(1).max(100).default(40),
  }),
  annotations: { title: 'Kartları listele', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => basePlan(null, 'Kartlar listelendi'),
  async run(scope, args) {
    const { user, handles: known } = scope.ctx;
    let query = user.from('cards').select('id, topic_id, kind, front, back, status, lapses, due');
    if (args.topic) {
      const id = known.idOf(args.topic, 'K');
      if (!id) return { text: `${args.topic} bilinmiyor: get_state ya da search ile konunun tutamacını al.`, isError: true };
      query = query.eq('topic_id', id);
    }
    if (args.course) {
      const id = known.idOf(args.course, 'D');
      if (!id) return { text: `${args.course} bilinmiyor: get_state ile dersin tutamacını al.`, isError: true };
      query = query.eq('course_id', id);
    }
    if (args.status !== 'all') query = query.eq('status', args.status);
    const words = searchWords(args.query ?? '');
    if (words) query = query.or(`front.ilike.%${words}%,back.ilike.%${words}%`);
    const { data, error } = await query.order('lapses', { ascending: false }).order('due', { ascending: true }).limit(args.limit);
    if (error) throw dbError('list cards', error);
    if (data.length === 0) return { text: 'Bu ölçütlere uyan kart yok.' };
    const lines = data.map((row) => {
      const front = row.kind === 'image' && !row.front.trim() ? '(resimli kart)' : oneLine(row.front, 160);
      const topic = row.topic_id ? ` · ${known.of('K', row.topic_id)}` : '';
      return `- [${known.of('C', row.id)}] ${CARD_STATUS_WORD[row.status] ?? row.status}${topic} · ${row.lapses} kez unutuldu · ${front} → ${oneLine(row.back, 160)}`;
    });
    return { text: [`${data.length} kart:`, ...lines].join('\n') };
  },
});

const manageCards = tool({
  name: 'manage_cards',
  description:
    'Keep the student\'s flashcards in order: suspend cards (they leave the review queue and keep their history), bring ' +
    'suspended ones back (activate), or delete cards. Deleting is final — the card\'s review history goes with it — so ' +
    'suspend unless the student asked for deletion. Drafts are approved by the student on the card, not here.',
  input: z.object({
    suspend: handles('Card (C…) to suspend.', 100),
    activate: handles('Suspended card (C…) to bring back.', 100),
    delete: handles('Card (C…) to delete for good.', 100),
  }),
  annotations: { title: 'Kartları düzenle', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan('Kartlar', `Kartlar: ${args.suspend?.length ?? 0} askıya, ${args.activate?.length ?? 0} geri, ${args.delete?.length ?? 0} silindi`),
  async run(scope, args) {
    const { user } = scope.ctx;
    const suspend = idsOf(scope, args.suspend, 'C');
    const activate = idsOf(scope, args.activate, 'C');
    const remove = idsOf(scope, args.delete, 'C');
    if (suspend.ids.length + activate.ids.length + remove.ids.length === 0) {
      return { text: ['Yapılacak bir şey verilmedi.', ...unknownLine([...suspend.unknown, ...activate.unknown, ...remove.unknown], 'list_cards')].join('\n'), isError: true };
    }
    if (overlapOf(suspend.ids, activate.ids, remove.ids).length > 0) {
      return { text: 'Aynı kart birden fazla listede: her kart için tek bir işlem seç. Hiçbir şey değişmedi.', isError: true };
    }
    const label = (row: { id: string; front: string }) => `[${scope.ctx.handles.of('C', row.id)}] ${oneLine(row.front, 80) || '(resimli kart)'}`;
    const lines: string[] = [];
    if (suspend.ids.length > 0) {
      const { data, error } = await user.from('cards').update({ status: 'suspended' }).in('id', suspend.ids).eq('status', 'active').select('id, front');
      if (error) throw dbError('suspend cards', error);
      lines.push(`Askıya alındı (${data.length}): ${data.map(label).join('; ') || '—'}`);
    }
    if (activate.ids.length > 0) {
      const { data, error } = await user.from('cards').update({ status: 'active' }).in('id', activate.ids).eq('status', 'suspended').select('id, front');
      if (error) throw dbError('activate cards', error);
      lines.push(`Yeniden etkin (${data.length}): ${data.map(label).join('; ') || '—'}`);
    }
    if (remove.ids.length > 0) {
      const { data, error } = await user.from('cards').delete().in('id', remove.ids).select('id, front, image_path');
      if (error) throw dbError('delete cards', error);
      lines.push(`Silindi (${data.length}): ${data.map(label).join('; ') || '—'}`);
      // A photo no card shows any more goes from storage with them, as on the Kartlar screen.
      const paths = [...new Set(data.flatMap((row) => (row.image_path ? [row.image_path] : [])))];
      if (paths.length > 0) {
        const { data: still } = await user.from('cards').select('image_path').in('image_path', paths);
        const orphans = paths.filter((path) => !(still ?? []).some((row) => row.image_path === path));
        if (orphans.length > 0) await user.storage.from('attachments').remove(orphans);
      }
    }
    scope.ctx.invalidate.add('cards');
    const text = [...lines, ...unknownLine([...suspend.unknown, ...activate.unknown, ...remove.unknown], 'list_cards')].join('\n');
    return { text, summary: lines.join('\n') };
  },
});

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------
const NOTE_BODY_MAX = 100_000;
const NOTE_TAG_MAX = 40;
const EDITABLE_KINDS = ['general', 'lecture', 'concept', 'feynman'] as const;

export interface BodyEdit {
  markdown?: string;
  append?: string;
  replace?: readonly { find: string; with: string }[];
}

/**
 * The note's new text, or why it cannot be made. A replacement must find its
 * text exactly once: a word that occurs twice would change the wrong place.
 */
export function editedBody(body: string, edit: BodyEdit): { body: string } | { error: string } {
  const ways = [edit.markdown !== undefined, edit.append !== undefined, (edit.replace?.length ?? 0) > 0].filter(Boolean).length;
  if (ways > 1) return { error: 'markdown, append ve replace birlikte verilemez: birini seç.' };
  let next = body;
  if (edit.markdown !== undefined) next = edit.markdown;
  if (edit.append !== undefined) next = body.trim() ? `${body.replace(/\s+$/, '')}\n\n${edit.append}` : edit.append;
  for (const [index, item] of (edit.replace ?? []).entries()) {
    const first = next.indexOf(item.find);
    if (first < 0) return { error: `replace ${index + 1}: metin notta bulunamadı. Önce read_note ile güncel hâlini oku.` };
    if (next.indexOf(item.find, first + 1) >= 0) return { error: `replace ${index + 1}: metin notta birden çok yerde geçiyor; daha uzun bir parça ver.` };
    next = `${next.slice(0, first)}${item.with}${next.slice(first + item.find.length)}`;
  }
  if (next.length > NOTE_BODY_MAX) return { error: `Not en çok ${NOTE_BODY_MAX.toLocaleString('tr-TR')} karakter olabilir.` };
  return { body: next };
}

export function cleanNoteTags(tags: readonly string[]): string[] {
  const out: string[] = [];
  for (const tag of tags) {
    const clean = tag.trim().replace(/^#+/, '').trim().slice(0, NOTE_TAG_MAX);
    if (clean && !out.some((kept) => kept.toLocaleLowerCase('tr') === clean.toLocaleLowerCase('tr'))) out.push(clean);
  }
  return out;
}

const listNotes = tool({
  name: 'list_notes',
  description:
    'List the student\'s notes (Not merkezi) with their handles (N…), newest change first: the archive too, which get_state ' +
    'and search leave out. Narrow by kind, topic, course, tag or words in the title. Read one with read_note.',
  input: z.object({
    archived: z.boolean().default(false).describe('true: only archived notes. false: only notes in use.'),
    kind: z.enum(['general', 'lecture', 'concept', 'feynman', 'daily', 'canvas']).optional(),
    topic: handle('Topic (K…).').optional(),
    course: handle('Course (D…).').optional(),
    tag: z.string().max(NOTE_TAG_MAX).optional(),
    query: z.string().max(100).optional().describe('Words in the title.'),
    limit: z.number().int().min(1).max(100).default(40),
  }),
  annotations: { title: 'Notları listele', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  writes: false,
  plan: () => basePlan(null, 'Notlar listelendi'),
  async run(scope, args) {
    const { user, handles: known } = scope.ctx;
    let query = user.from('notes').select('id, title, kind, tags, topic_id, course_id, archived_at, updated_at').is('mas_project_id', null);
    query = args.archived ? query.not('archived_at', 'is', null) : query.is('archived_at', null);
    if (args.kind) query = query.eq('kind', args.kind);
    if (args.topic) {
      const id = known.idOf(args.topic, 'K');
      if (!id) return { text: `${args.topic} bilinmiyor: get_state ya da search ile konunun tutamacını al.`, isError: true };
      query = query.eq('topic_id', id);
    }
    if (args.course) {
      const id = known.idOf(args.course, 'D');
      if (!id) return { text: `${args.course} bilinmiyor: get_state ile dersin tutamacını al.`, isError: true };
      query = query.eq('course_id', id);
    }
    if (args.tag) query = query.contains('tags', cleanNoteTags([args.tag]));
    const words = searchWords(args.query ?? '');
    if (words) query = query.ilike('title', `%${words}%`);
    const { data, error } = await query.order('updated_at', { ascending: false }).limit(args.limit);
    if (error) throw dbError('list notes', error);
    if (data.length === 0) return { text: args.archived ? 'Bu ölçütlere uyan arşivlenmiş not yok.' : 'Bu ölçütlere uyan not yok.' };
    const lines = data.map((row) => {
      const place = row.topic_id ? ` · ${known.of('K', row.topic_id)}` : row.course_id ? ` · ${known.of('D', row.course_id)}` : '';
      const tags = row.tags.length > 0 ? ` · #${row.tags.join(' #')}` : '';
      return `- [${known.of('N', row.id)}] ${oneLine(row.title, 120)} · ${row.kind}${place}${tags} · ${row.updated_at.slice(0, 10)}`;
    });
    return { text: [`${data.length} not:`, ...lines].join('\n') };
  },
});

const updateNote = tool({
  name: 'update_note',
  description:
    'Edit one of the student\'s notes (N…). Give the new text one way: replace (exact pieces, each found once — best for a ' +
    'small fix), append (added at the end) or markdown (the whole note again, after read_note). You can also change the ' +
    'title (links written with the old title follow it), tags or kind. The earlier text stays under "Sürümler". A ' +
    'whiteboard (canvas) keeps its body: only its title and tags change here.',
  input: z.object({
    note: handle('Note (N…).'),
    title: z.string().trim().min(1).max(200).optional(),
    markdown: z.string().max(NOTE_BODY_MAX).optional().describe('The whole new text of the note.'),
    append: z.string().min(1).max(NOTE_BODY_MAX).optional().describe('Text added to the end.'),
    replace: z
      .array(z.object({ find: z.string().min(1).max(5000), with: z.string().max(20_000) }))
      .max(20)
      .optional()
      .describe('Exact pieces of the current text and what replaces them.'),
    tags: z.array(z.string().max(NOTE_TAG_MAX)).max(20).optional().describe('The note\'s whole tag list.'),
    kind: z.enum(EDITABLE_KINDS).optional(),
  }),
  annotations: { title: 'Notu düzenle', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan(`📝 Not düzenlendi: ${args.note}`, `${args.note} notu düzenlendi`, args.title ?? ''),
  async run(scope, args) {
    const { user, handles: known } = scope.ctx;
    const id = known.idOf(args.note, 'N');
    if (!id) return { text: `${args.note} bilinmiyor: list_notes, get_state ya da search ile notun tutamacını al.`, isError: true };
    const { data: note, error } = await user.from('notes').select('id, title, body, kind').eq('id', id).is('mas_project_id', null).maybeSingle();
    if (error) throw dbError('load note', error);
    if (!note) return { text: 'Bu not bulunamadı.', isError: true };

    const changesBody = args.markdown !== undefined || args.append !== undefined || (args.replace?.length ?? 0) > 0;
    if (changesBody && note.kind === 'canvas') return { text: 'Bu bir beyaz tahta: içeriği JSON, buradan değiştirilemez. Başlığını ve etiketlerini değiştirebilirsin.', isError: true };
    if (args.kind && (note.kind === 'canvas' || note.kind === 'daily')) return { text: 'Beyaz tahtanın ve günlük notun türü değiştirilemez.', isError: true };
    const edited = editedBody(note.body, { markdown: args.markdown, append: args.append, replace: args.replace });
    if ('error' in edited) return { text: `${edited.error} Not değişmedi.`, isError: true };

    const changed: string[] = [];
    if (changesBody && edited.body !== note.body) {
      const { error: writeError } = await user.rpc('write_note_body', { p_note_id: id, p_body: edited.body, p_reason: 'assistant' });
      if (writeError) throw dbError('write note', writeError);
      changed.push('metin');
    }
    const patch = {
      ...(args.title && args.title !== note.title ? { title: args.title } : {}),
      ...(args.tags ? { tags: cleanNoteTags(args.tags) } : {}),
      ...(args.kind && args.kind !== note.kind ? { kind: args.kind } : {}),
    };
    if (Object.keys(patch).length > 0) {
      const { error: patchError } = await user.from('notes').update(patch).eq('id', id);
      if (patchError) throw dbError('update note', patchError);
      if ('title' in patch) changed.push('başlık');
      if ('tags' in patch) changed.push('etiketler');
      if ('kind' in patch) changed.push('tür');
    }
    if (changed.length === 0) return { text: `[${args.note}] zaten böyle; bir şey değişmedi.` };
    const name = args.title ?? note.title;
    return {
      text: `[${args.note}] "${name}" güncellendi: ${changed.join(', ')}.${changed.includes('metin') ? ' Önceki metin Sürümler\'de duruyor.' : ''}`,
      summary: `[${args.note}] "${name}" güncellendi: ${changed.join(', ')}.`,
    };
  },
});

const manageNotes = tool({
  name: 'manage_notes',
  description:
    'Archive notes (N…: out of the lists, nothing lost), bring archived ones back, or delete notes. Deleting is final — the ' +
    'note and all its versions go, and links to it wait as unresolved — so archive unless the student asked to delete that ' +
    'very note.',
  input: z.object({
    archive: handles('Note (N…) to archive.', 50),
    unarchive: handles('Archived note (N…) to bring back.', 50),
    delete: handles('Note (N…) to delete for good.', 20),
  }),
  annotations: { title: 'Notları düzenle', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => basePlan('Notlar', `Notlar: ${args.archive?.length ?? 0} arşive, ${args.unarchive?.length ?? 0} geri, ${args.delete?.length ?? 0} silindi`),
  async run(scope, args) {
    const { user, handles: known } = scope.ctx;
    const archive = idsOf(scope, args.archive, 'N');
    const unarchive = idsOf(scope, args.unarchive, 'N');
    const remove = idsOf(scope, args.delete, 'N');
    const unknown = unknownLine([...archive.unknown, ...unarchive.unknown, ...remove.unknown], 'list_notes');
    if (archive.ids.length + unarchive.ids.length + remove.ids.length === 0) return { text: ['Yapılacak bir şey verilmedi.', ...unknown].join('\n'), isError: true };
    if (overlapOf(archive.ids, unarchive.ids, remove.ids).length > 0) return { text: 'Aynı not birden fazla listede: her not için tek bir işlem seç. Hiçbir şey değişmedi.', isError: true };
    const label = (row: { id: string; title: string }) => `[${known.of('N', row.id)}] ${oneLine(row.title, 80)}`;
    const lines: string[] = [];
    if (archive.ids.length > 0) {
      const { data, error } = await user.from('notes').update({ archived_at: new Date().toISOString() }).in('id', archive.ids).is('mas_project_id', null).is('archived_at', null).select('id, title');
      if (error) throw dbError('archive notes', error);
      lines.push(`Arşivlendi (${data.length}): ${data.map(label).join('; ') || '—'}`);
    }
    if (unarchive.ids.length > 0) {
      const { data, error } = await user.from('notes').update({ archived_at: null }).in('id', unarchive.ids).is('mas_project_id', null).not('archived_at', 'is', null).select('id, title');
      if (error) throw dbError('unarchive notes', error);
      lines.push(`Arşivden çıktı (${data.length}): ${data.map(label).join('; ') || '—'}`);
    }
    if (remove.ids.length > 0) {
      const { data, error } = await user.from('notes').delete().in('id', remove.ids).is('mas_project_id', null).select('id, title');
      if (error) throw dbError('delete notes', error);
      lines.push(`Silindi (${data.length}): ${data.map(label).join('; ') || '—'}`);
    }
    return { text: [...lines, ...unknown].join('\n'), summary: lines.join('\n') };
  },
});

export const LIBRARY_TOOLS: readonly ToolDef[] = [listCards, manageCards, listNotes, updateNote, manageNotes] as ToolDef[];
