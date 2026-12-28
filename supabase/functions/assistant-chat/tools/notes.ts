// read_note: the student's own notes, read on the model's ask (noteReads).
// The prompt lists them by title only (NOTES); their text comes here, links
// as words and a long note cut at its headings (notes.ts).
import type { AssistantStep } from '../../_shared/contracts/assistant.contract.ts';
import { isModuleOpen, moduleClosedText } from '../../_shared/domain/modules.ts';
import { promptAttribute, sanitiseForPrompt } from '../../_shared/llm/guards.ts';
import { noteForPrompt } from '../notes.ts';
import { resultBlock } from '../prompt.ts';
import type { ToolContext } from './context.ts';

/** Room for one note's text in TOOL RESULTS. */
const NOTE_ROOM = 9_000;
const MAX_READS = 4;

export async function readNotes(ctx: ToolContext, reads: AssistantStep['noteReads']): Promise<string[]> {
  const wanted = reads
    .slice(0, MAX_READS)
    .map((read) => ({ handle: read.noteId, id: ctx.handles.idOf(read.noteId, 'N'), heading: read.heading?.trim() || null }));
  if (wanted.length === 0) return [];
  if (!isModuleOpen(ctx.snapshot.context.hiddenModules, 'notes')) return [resultBlock('read_note', [moduleClosedText('notes')])];
  const unknown = wanted.filter((read) => read.id === null);
  const ids = [...new Set(wanted.flatMap((read) => (read.id ? [read.id] : [])))];
  const blocks: string[] = [];
  if (unknown.length > 0) blocks.push(resultBlock('read_note', [`Bilinmeyen not: ${unknown.map((read) => read.handle).join(', ')} — NOTES'taki bir N… kullan.`]));
  if (ids.length === 0) return blocks;

  try {
    const rows = await ctx.answer.run('read_note', `${ids.length === 1 ? 'Not' : `${ids.length} not`} okunuyor`, wanted.flatMap((read) => (read.id ? [read.handle] : [])), async () => {
      const { data, error } = await ctx.user.from('notes').select('id, title, body, updated_at').in('id', ids);
      if (error) throw new Error(`Notlar okunamadı: ${error.message}`);
      const chars = data.reduce((sum, row) => sum + row.body.length, 0);
      return { value: data, detail: `${data.length} not · ${chars.toLocaleString('tr-TR')} karakter` };
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const read of wanted) {
      if (!read.id) continue;
      const row = byId.get(read.id);
      if (!row) {
        blocks.push(resultBlock(`read_note ${read.handle}`, ['Bu not yok ya da silinmiş.']));
        continue;
      }
      const { text, missingHeading } = noteForPrompt(row.body, { heading: read.heading, max: NOTE_ROOM });
      blocks.push(
        [
          `<note handle="${ctx.handles.of('N', row.id)}" title="${promptAttribute(row.title, 120)}"${read.heading && !missingHeading ? ` section="${promptAttribute(read.heading, 120)}"` : ''}>`,
          missingHeading ? `(Bu notta "${sanitiseForPrompt(read.heading ?? '', 120)}" başlığı yok; notun tamamı:)` : null,
          text,
          '</note>',
        ]
          .filter((part): part is string => part !== null)
          .join('\n'),
      );
    }
  } catch (error) {
    blocks.push(resultBlock('read_note', [`Okunamadı: ${error instanceof Error ? error.message : String(error)}`]));
  }
  return blocks;
}
