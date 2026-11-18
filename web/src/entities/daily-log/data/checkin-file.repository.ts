import { BaseRepository } from '@shared/api/repository';
import { AppError } from '@shared/lib/errors';
import type { CheckinAttachment, NewCheckinFile } from '../domain/daily-log';

/** The check-in's own bucket: private, one folder per student, 10 MB a file. */
export const CHECKIN_FILE_BUCKET = 'checkin-attachments';
export const MAX_CHECKIN_FILE_BYTES = 10 * 1024 * 1024;
const SELECT = 'id, original_filename, mime_type, size_bytes';

export class CheckinFileRepository extends BaseRepository {
  /** Uploads to the student's private folder, then records the row against the report. */
  async add(dailyLogId: string, file: NewCheckinFile): Promise<CheckinAttachment> {
    const userId = await this.requireUserId();
    const storagePath = `${userId}/${file.objectName}`;

    const { error: uploadError } = await this.db.storage
      .from(CHECKIN_FILE_BUCKET)
      .upload(storagePath, file.file, { contentType: file.mimeType, upsert: false });
    if (uploadError && !/already exists|duplicate/i.test(uploadError.message)) {
      throw /exceeded|maximum size|too large/i.test(uploadError.message)
        ? new AppError('validation', 'Dosya 10 MB sınırını aşıyor.', { cause: uploadError })
        : /network|fetch/i.test(uploadError.message)
          ? new AppError('network', 'Bağlantı yok gibi görünüyor.', { cause: uploadError })
          : new AppError('server', 'Dosya yüklenemedi.', { cause: uploadError });
    }

    const row = await this.execute(
      'daily_log_attachments.add',
      this.db
        .from('daily_log_attachments')
        .insert({
          user_id: userId,
          daily_log_id: dailyLogId,
          storage_path: storagePath,
          original_filename: file.filename.slice(0, 255),
          mime_type: file.mimeType,
          size_bytes: file.file.size,
        })
        .select(SELECT)
        .single(),
    );
    return { id: row.id, filename: row.original_filename, mimeType: row.mime_type, sizeBytes: row.size_bytes };
  }
}

export const checkinFileRepository = new CheckinFileRepository();
