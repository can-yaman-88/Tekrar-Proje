// file_chat_files: a file dropped into the chat, kept where it belongs.
//
// "Ödev 4'ün çözümleri ekte" should never have to be attached twice: the
// assistant says which task or topic each file is for, and a copy becomes an
// ordinary attachment there — in the attachments bucket, counted against the
// same space (1 GB), listed on the task and topic screens. The chat keeps its own
// copy with its message. A copy whose row could not be written is removed.
import type { AssistantStep, FilesFiledCard } from '../../_shared/contracts/assistant.contract.ts';
import { sha256Hex } from '../../_shared/files/file-text.ts';
import { ATTACHMENT_QUOTA_BYTES, ATTACHMENT_QUOTA_LABEL } from '../../_shared/files/quota.ts';
import { resultBlock } from '../prompt.ts';
import { type ToolContext, describeFailure } from './context.ts';

const KEPT_BUCKET = 'attachments';
const EXTENSION_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** "Hafta_3-slaytlar.pdf" → "Hafta 3-slaytlar", as the app names a file it is handed. */
export function titleFromFilename(filename: string): string {
  const base = filename.split('/').pop() ?? '';
  const withoutExtension = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
  return withoutExtension.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200).trim() || 'Dosya';
}

export async function fileChatFiles(
  ctx: ToolContext,
  placements: AssistantStep['filePlacements'],
  done: Set<string>,
): Promise<string[]> {
  if (placements.length === 0) return [];
  const files = [...ctx.snapshot.files, ...ctx.snapshot.earlierFiles];
  const card: FilesFiledCard = { type: 'files_filed', id: ctx.answer.nextCardId('files'), files: [] };
  const lines: string[] = [];

  await ctx.answer.run('file_chat_files', 'Dosyalar yerlerine kaydediliyor', [], async () => {
    const { data: usedBytes, error: usageError } = await ctx.service.rpc('attachment_bytes_used', { p_user: ctx.userId });
    if (usageError) ctx.log.info('attachment_usage_read_failed', { message: usageError.message });
    let used = typeof usedBytes === 'number' ? usedBytes : 0;

    for (const placement of placements.slice(0, 10)) {
      const fileId = ctx.handles.idOf(placement.fileId, 'F');
      const file = fileId === null ? undefined : files.find((row) => row.id === fileId);
      if (!file) {
        lines.push(`${placement.fileId}: böyle bir dosya yok.`);
        continue;
      }
      const handle = ctx.handles.of('F', file.id);
      const taskId = ctx.handles.idOf(placement.taskId, 'T');
      const task = taskId === null ? null : (ctx.snapshot.context.tasks.find((row) => row.id === taskId) ?? null);
      const topicId = task?.topicId ?? ctx.handles.idOf(placement.topicId, 'K');
      const key = `file:${file.id}:${task?.id ?? ''}:${topicId ?? ''}`;
      if (done.has(key)) continue;
      done.add(key);
      const skip = (note: string) => {
        card.files.push({
          fileId: file.id,
          handle,
          name: file.filename,
          status: 'skipped',
          attachmentId: null,
          taskId: task?.id ?? null,
          topicId,
          targetTitle: null,
          note,
        });
        lines.push(`${handle} ${file.filename}: ${note}`);
      };
      if (topicId === null) {
        skip('görev ya da konu tanınmadı, yerleştirilmedi');
        continue;
      }
      const extension = EXTENSION_BY_MIME[file.mimeType];
      if (!extension) {
        skip('bu dosya türü ek olarak tutulamıyor');
        continue;
      }
      if (used + file.sizeBytes > ATTACHMENT_QUOTA_BYTES) {
        skip(`ek alanın (${ATTACHMENT_QUOTA_LABEL}) dolu; eski ekleri silerek yer açabilirsin`);
        continue;
      }
      const bytes = await ctx.repo.download(file);
      if (!bytes) {
        skip('dosya okunamadı');
        continue;
      }
      const id = crypto.randomUUID();
      const path = `${ctx.userId}/${id}.${extension}`;
      const { error: uploadError } = await ctx.service.storage
        .from(KEPT_BUCKET)
        .upload(path, bytes, { contentType: file.mimeType, upsert: false });
      if (uploadError) {
        ctx.log.error('chat_file_keep_upload_failed', { message: uploadError.message });
        skip('kopyalanamadı');
        continue;
      }
      const title = (placement.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || titleFromFilename(file.filename);
      const { error } = await ctx.service.from('attachments').insert({
        id,
        user_id: ctx.userId,
        topic_id: topicId,
        task_id: task?.id ?? null,
        kind: 'file',
        title,
        storage_path: path,
        mime_type: file.mimeType,
        size_bytes: bytes.byteLength,
        origin: 'assistant_file',
        // The same bytes: what was read out of the chat's copy (a scan included) is this file's too.
        content_sha256: await sha256Hex(bytes),
        no_handwriting: file.noHandwriting,
      });
      if (error) {
        ctx.log.error('chat_file_keep_row_failed', { message: error.message });
        const { error: removeError } = await ctx.service.storage.from(KEPT_BUCKET).remove([path]);
        if (removeError) ctx.log.error('chat_file_orphan_remove_failed', { message: removeError.message });
        skip(`kaydedilemedi: ${describeFailure(error)}`);
        continue;
      }
      used += bytes.byteLength;
      const topic = ctx.snapshot.context.topics.find((row) => row.id === topicId);
      const target = task ? task.title : (topic?.title ?? null);
      card.files.push({
        fileId: file.id,
        handle,
        name: file.filename,
        status: 'filed',
        attachmentId: id,
        taskId: task?.id ?? null,
        topicId,
        targetTitle: target,
        note: null,
      });
      lines.push(
        `${handle} ${file.filename} → "${title}" olarak ${task ? `görevin ekine [${ctx.handles.of('T', task.id)}]` : `konunun ekine [${ctx.handles.of('K', topicId)}]`} kaydedildi [${ctx.handles.of('E', id)}].`,
      );
    }
    return { value: null, detail: `${card.files.filter((row) => row.status === 'filed').length} dosya` };
  });
  if (card.files.length > 0) ctx.answer.addCard(card);
  if (card.files.some((row) => row.status === 'filed')) ctx.invalidate.add('attachments');
  return lines.length === 0 ? [] : [resultBlock('file_chat_files', lines)];
}
