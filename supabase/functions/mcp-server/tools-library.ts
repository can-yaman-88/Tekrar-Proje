// The student's flashcards and notes, kept in order by an outside AI: what the
// Kartlar and Notlar screens can do by hand. Everything goes through the
// student's own client, so row security holds, and a note's body is written
// with write_note_body, so its earlier text stays under "Sürümler".
//
// A MAS project's notes are the project's: the study side neither lists nor
// changes them (the glass wall).
import { z } from 'zod';
import { CARD_TYPE_LABELS, CardTypeSchema } from '../_shared/contracts/cards.contract.ts';
import type { TablesUpdate } from '../_shared/database.types.ts';
import { HttpError } from '../_shared/errors.ts';
import { sanitiseForPrompt } from '../_shared/llm/guards.ts';
import { formatItemResults, type ItemResult } from './errors.ts';
import { editedBody } from './text-edit.ts';
import { basePlan, handle, handles, requestIdField, tool, type ToolDef } from './tool-def.ts';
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
    let query = user.from('cards').select('id, topic_id, kind, card_type, front, back, status, lapses, due');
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
      const typeTag = row.card_type && row.card_type in CARD_TYPE_LABELS
        ? ` · ${CARD_TYPE_LABELS[row.card_type as keyof typeof CARD_TYPE_LABELS]}`
        : '';
      return `- [${known.of('C', row.id)}] ${CARD_STATUS_WORD[row.status] ?? row.status}${typeTag}${topic} · ${row.lapses} kez unutuldu · ${front} → ${oneLine(row.back, 160)}`;
    });
    return { text: [`${data.length} kart:`, ...lines].join('\n') };
  },
});

const CardEditItemSchema = z.object({
  card: handle('Card handle (C…) to edit.'),
  front: z.string().trim().min(1).max(4000).optional().describe('Updated front prompt (for situation_action: "Durum: …").'),
  back: z.string().trim().max(8000).optional().describe('Updated back answer (for situation_action: "Ne yapılır / nasıl yapılır: … · Olası hata: …").'),
  extra: z.string().trim().max(4000).nullable().optional().describe('Optional extra note (null clears it).'),
  cardType: CardTypeSchema.nullable().optional().describe('Optional card type (first_step | cloze_boundary | sanity_check | trap_correction | quiz_variant | situation_action | null).'),
});

const manageCards = tool({
  name: 'manage_cards',
  description:
    'Keep the student\'s flashcards in order: approve draft cards into the active review queue (`approve`, available to all MCP ' +
    'actors including claude_scheduled), edit wording or `cardType` (`edit` — preserves FSRS schedule & review history while ' +
    'archiving prior text in `card_versions`; supports `situation_action` with front "Durum: …" and back "Ne yapılır / nasıl ' +
    'yapılır: … · Olası hata: …"), suspend cards, bring suspended ones back (`activate`), or delete cards. Deleting is final — ' +
    'suspend unless the student asked for deletion. Returns per-item K7 results.',
  input: z.object({
    approve: handles('Draft card (C…) to approve into the active review queue.', 100),
    edit: z.array(CardEditItemSchema).max(50).optional().describe('Edit card text/type without resetting FSRS history.'),
    suspend: handles('Card (C…) to suspend.', 100),
    activate: handles('Suspended card (C…) to bring back.', 100),
    delete: handles('Card (C…) to delete for good.', 100),
    requestId: requestIdField(),
  }),
  annotations: { title: 'Kartları düzenle', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  writes: true,
  plan: (args) => ({
    ...basePlan(
      'Kartlar',
      `Kartlar: ${args.approve?.length ?? 0} onay, ${args.edit?.length ?? 0} düzenleme, ${args.suspend?.length ?? 0} askıya, ${args.activate?.length ?? 0} geri, ${args.delete?.length ?? 0} silindi`,
    ),
    requestId: args.requestId,
  }),
  async run(scope, args) {
    const { user, service, userId, handles: known } = scope.ctx;
    const approve = idsOf(scope, args.approve, 'C');
    const suspend = idsOf(scope, args.suspend, 'C');
    const activate = idsOf(scope, args.activate, 'C');
    const remove = idsOf(scope, args.delete, 'C');
    const edits = args.edit ?? [];

    const editResolvedIds: string[] = [];
    for (const item of edits) {
      const id = known.idOf(item.card, 'C');
      if (id) editResolvedIds.push(id);
    }

    if (approve.ids.length + edits.length + suspend.ids.length + activate.ids.length + remove.ids.length === 0) {
      return {
        text: [
          'Yapılacak bir şey verilmedi.',
          ...unknownLine([...approve.unknown, ...suspend.unknown, ...activate.unknown, ...remove.unknown], 'list_cards'),
        ].join('\n'),
        isError: true,
      };
    }
    if (
      overlapOf(approve.ids, suspend.ids, activate.ids, remove.ids).length > 0 ||
      overlapOf(editResolvedIds, remove.ids).length > 0
    ) {
      return { text: 'Aynı kart birden fazla listede: her kart için çelişmeyen işlem seç. Hiçbir şey değişmedi.', isError: true };
    }

    const label = (row: { id: string; front: string }) => `[${known.of('C', row.id)}] ${oneLine(row.front, 80) || '(resimli kart)'}`;
    const lines: string[] = [];
    const results: ItemResult[] = [];
    let idx = 0;

    const approvedHandles: string[] = [];
    const editedHandles: string[] = [];
    const suspendedHandles: string[] = [];
    const activatedHandles: string[] = [];
    const deletedHandles: string[] = [];

    // 1. Edit (preserves FSRS schedule & review history; old wording saved in card_versions).
    if (edits.length > 0) {
      const editedLabels: string[] = [];
      for (const item of edits) {
        const currentIdx = idx++;
        const cardId = known.idOf(item.card, 'C');
        if (!cardId) {
          results.push({ index: currentIdx, input: item.card, status: 'rejected', reason: `${item.card} kartı bulunamadı.` });
          continue;
        }
        const { data: existing, error: loadErr } = await user
          .from('cards')
          .select('id, kind, front, back, extra, card_type')
          .eq('id', cardId)
          .maybeSingle();
        if (loadErr) throw dbError('load card for edit', loadErr);
        if (!existing) {
          results.push({ index: currentIdx, input: item.card, status: 'rejected', reason: 'Kart bulunamadı.' });
          continue;
        }

        const nextFront = item.front !== undefined ? item.front : existing.front;
        const nextBack = item.back !== undefined ? item.back : existing.back;
        const nextExtra = item.extra !== undefined ? (item.extra && item.extra.trim() ? item.extra.trim() : null) : existing.extra;
        const nextType = item.cardType !== undefined ? item.cardType : existing.card_type;

        if (nextType === 'cloze_boundary' && existing.kind !== 'cloze') {
          results.push({
            index: currentIdx,
            input: item.card,
            status: 'rejected',
            reason: 'cloze_boundary türü yalnızca boşluk doldurma (cloze) kartlarında kullanılabilir.',
          });
          continue;
        }
        if (nextType !== null && nextType !== 'cloze_boundary' && existing.kind === 'cloze') {
          results.push({
            index: currentIdx,
            input: item.card,
            status: 'rejected',
            reason: 'Boşluk doldurma (cloze) kartına yalnızca cloze_boundary veya null tür verilebilir.',
          });
          continue;
        }
        if (existing.kind === 'basic' && nextBack.trim().length === 0) {
          results.push({ index: currentIdx, input: item.card, status: 'rejected', reason: 'Temel kartın arka yüzü boş olamaz.' });
          continue;
        }
        if (existing.kind === 'cloze' && !nextFront.includes('{{c')) {
          results.push({ index: currentIdx, input: item.card, status: 'rejected', reason: 'Boşluk doldurma kartında {{c1::…}} boşluğu olmalı.' });
          continue;
        }

        const changed =
          nextFront !== existing.front ||
          nextBack !== existing.back ||
          nextExtra !== existing.extra ||
          nextType !== existing.card_type;
        const cHandle = known.of('C', existing.id);
        if (!changed) {
          results.push({ index: currentIdx, input: item.card, status: 'skipped', reason: 'Değişiklik yok.', handle: cHandle });
          continue;
        }

        const { error: verErr } = await service.from('card_versions').insert({
          user_id: userId,
          card_id: existing.id,
          front: existing.front,
          back: existing.back,
          extra: existing.extra,
          card_type: existing.card_type,
          actor: scope.deps.session.actorKind,
        });
        if (verErr) throw dbError('insert card version', verErr);

        const patch: TablesUpdate<'cards'> = {
          ...(item.front !== undefined ? { front: nextFront } : {}),
          ...(item.back !== undefined ? { back: nextBack } : {}),
          ...(item.extra !== undefined ? { extra: nextExtra } : {}),
          ...(item.cardType !== undefined ? { card_type: nextType } : {}),
        };
        const { error: updErr } = await user.from('cards').update(patch).eq('id', existing.id);
        if (updErr) {
          if (updErr.code === '23514' || updErr.code === 'P0001') {
            results.push({ index: currentIdx, input: item.card, status: 'rejected', reason: updErr.message });
            continue;
          }
          throw dbError('edit card', updErr);
        }
        editedHandles.push(cHandle);
        editedLabels.push(label({ id: existing.id, front: nextFront }));
        results.push({ index: currentIdx, input: item.card, status: 'applied', handle: cHandle });
      }
      lines.push(`Düzenlendi (${editedHandles.length}): ${editedLabels.join('; ') || '—'}`);
    }

    // 2. Approve (draft → active; allowed for every MCP actor including claude_scheduled, R15).
    if ((args.approve?.length ?? 0) > 0) {
      const { data, error } = approve.ids.length > 0
        ? await user.from('cards').update({ status: 'active' }).in('id', approve.ids).eq('status', 'draft').select('id, front')
        : { data: [] as { id: string; front: string }[], error: null };
      if (error) throw dbError('approve cards', error);
      const appliedIds = new Set(data.map((row) => row.id));
      for (const row of data) approvedHandles.push(known.of('C', row.id));
      for (const raw of args.approve ?? []) {
        const currentIdx = idx++;
        const id = known.idOf(raw, 'C');
        if (!id) results.push({ index: currentIdx, input: raw, status: 'rejected', reason: 'Kart bulunamadı.' });
        else if (appliedIds.has(id)) results.push({ index: currentIdx, input: raw, status: 'applied', handle: known.of('C', id) });
        else results.push({ index: currentIdx, input: raw, status: 'skipped', reason: 'Taslak durumda değil.', handle: known.of('C', id) });
      }
      lines.push(`Onaylandı (${data.length}): ${data.map(label).join('; ') || '—'}`);
    }

    // 3. Suspend
    if ((args.suspend?.length ?? 0) > 0) {
      const { data, error } = suspend.ids.length > 0
        ? await user.from('cards').update({ status: 'suspended' }).in('id', suspend.ids).eq('status', 'active').select('id, front')
        : { data: [] as { id: string; front: string }[], error: null };
      if (error) throw dbError('suspend cards', error);
      const appliedIds = new Set(data.map((row) => row.id));
      for (const row of data) suspendedHandles.push(known.of('C', row.id));
      for (const raw of args.suspend ?? []) {
        const currentIdx = idx++;
        const id = known.idOf(raw, 'C');
        if (!id) results.push({ index: currentIdx, input: raw, status: 'rejected', reason: 'Kart bulunamadı.' });
        else if (appliedIds.has(id)) results.push({ index: currentIdx, input: raw, status: 'applied', handle: known.of('C', id) });
        else results.push({ index: currentIdx, input: raw, status: 'skipped', reason: 'Etkin durumda değil.', handle: known.of('C', id) });
      }
      lines.push(`Askıya alındı (${data.length}): ${data.map(label).join('; ') || '—'}`);
    }

    // 4. Activate
    if ((args.activate?.length ?? 0) > 0) {
      const { data, error } = activate.ids.length > 0
        ? await user.from('cards').update({ status: 'active' }).in('id', activate.ids).eq('status', 'suspended').select('id, front')
        : { data: [] as { id: string; front: string }[], error: null };
      if (error) throw dbError('activate cards', error);
      const appliedIds = new Set(data.map((row) => row.id));
      for (const row of data) activatedHandles.push(known.of('C', row.id));
      for (const raw of args.activate ?? []) {
        const currentIdx = idx++;
        const id = known.idOf(raw, 'C');
        if (!id) results.push({ index: currentIdx, input: raw, status: 'rejected', reason: 'Kart bulunamadı.' });
        else if (appliedIds.has(id)) results.push({ index: currentIdx, input: raw, status: 'applied', handle: known.of('C', id) });
        else results.push({ index: currentIdx, input: raw, status: 'skipped', reason: 'Askıda değil.', handle: known.of('C', id) });
      }
      lines.push(`Yeniden etkin (${data.length}): ${data.map(label).join('; ') || '—'}`);
    }

    // 5. Delete
    if ((args.delete?.length ?? 0) > 0) {
      const { data, error } = remove.ids.length > 0
        ? await user.from('cards').delete().in('id', remove.ids).select('id, front, image_path')
        : { data: [] as { id: string; front: string; image_path: string | null }[], error: null };
      if (error) throw dbError('delete cards', error);
      const deletedIds = new Set(data.map((row) => row.id));
      for (const row of data) deletedHandles.push(known.of('C', row.id));
      for (const raw of args.delete ?? []) {
        const currentIdx = idx++;
        const id = known.idOf(raw, 'C');
        if (!id) results.push({ index: currentIdx, input: raw, status: 'rejected', reason: 'Kart bulunamadı.' });
        else if (deletedIds.has(id)) results.push({ index: currentIdx, input: raw, status: 'applied', handle: known.of('C', id) });
        else results.push({ index: currentIdx, input: raw, status: 'skipped', reason: 'Zaten silinmiş.', handle: known.of('C', id) });
      }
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
    const detail = formatItemResults(results);
    const text = [
      ...lines,
      ...(detail ? [detail] : []),
      ...unknownLine([...approve.unknown, ...suspend.unknown, ...activate.unknown, ...remove.unknown], 'list_cards'),
    ].join('\n');
    return {
      text,
      summary: lines.join('\n'),
      structured: {
        approved: approvedHandles,
        edited: editedHandles,
        suspended: suspendedHandles,
        activated: activatedHandles,
        deleted: deletedHandles,
        results,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------
const NOTE_BODY_MAX = 100_000;
const NOTE_TAG_MAX = 40;
const EDITABLE_KINDS = ['general', 'lecture', 'concept', 'feynman'] as const;

export { type BodyEdit, editedBody } from './text-edit.ts';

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
    'List the student\'s notes (Not merkezi) with their handles (N…), newest change first (or newest daily_date first, ' +
    'including future dates, when kind is "daily"): the archive too, which get_state and search leave out. Narrow by kind, ' +
    'topic, course, tag or words in the title. Read one with read_note.',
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
    let query = user.from('notes').select('id, title, kind, tags, topic_id, course_id, archived_at, updated_at, daily_date').is('mas_project_id', null);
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
    if (args.kind === 'daily') {
      query = query.order('daily_date', { ascending: false, nullsFirst: false });
    }
    const { data, error } = await query.order('updated_at', { ascending: false }).limit(args.limit);
    if (error) throw dbError('list notes', error);
    if (data.length === 0) {
      return {
        text: args.archived ? 'Bu ölçütlere uyan arşivlenmiş not yok.' : 'Bu ölçütlere uyan not yok.',
        structured: { notes: [] },
      };
    }
    const lines = data.map((row) => {
      const place = row.topic_id ? ` · ${known.of('K', row.topic_id)}` : row.course_id ? ` · ${known.of('D', row.course_id)}` : '';
      const tags = row.tags.length > 0 ? ` · #${row.tags.join(' #')}` : '';
      const dateCol = row.daily_date ?? row.updated_at.slice(0, 10);
      return `- [${known.of('N', row.id)}] ${oneLine(row.title, 120)} · ${row.kind}${place}${tags} · ${dateCol}`;
    });
    return {
      text: [`${data.length} not:`, ...lines].join('\n'),
      structured: {
        notes: data.map((row) => ({
          handle: known.of('N', row.id),
          title: row.title,
          kind: row.kind,
          dailyDate: row.daily_date,
          updatedAt: row.updated_at,
          tags: row.tags,
        })),
      },
    };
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
