import type { AttachmentMime } from '@contracts/enums.contract';
import { acceptedMime } from '@entities/attachment';
import { MAX_CHECKIN_FILE_BYTES } from '@entities/daily-log';
import { showToast } from '@shared/lib/toast';
import { useCallback, useState } from 'react';

export const MAX_CHECKIN_FILES = 5;
export const CHECKIN_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';

/** A file picked or dropped for the report; uploaded only when it is sent. */
export interface PickedCheckinFile {
  /** Stable for the same file, so a retry knows what is already uploaded. */
  key: string;
  file: File;
  mimeType: AttachmentMime;
}

export const fileKey = (file: File): string => `${file.name}:${file.size}:${file.lastModified}`;

/**
 * The report's files, in the order they will be read: the first is F1, the
 * second F2… — the server numbers them in upload order, and they go up one
 * after another in this order.
 */
export function useCheckinFiles() {
  const [files, setFiles] = useState<PickedCheckinFile[]>([]);

  const add = useCallback((incoming: readonly File[]) => {
    setFiles((current) => {
      const next = [...current];
      const refused: string[] = [];
      for (const file of incoming) {
        const mimeType = acceptedMime(file.type, file.name);
        if (!mimeType) {
          refused.push(`"${file.name}": yalnızca PDF, JPEG, PNG ve WebP`);
          continue;
        }
        if (file.size > MAX_CHECKIN_FILE_BYTES) {
          refused.push(`"${file.name}": 10 MB sınırını aşıyor`);
          continue;
        }
        if (next.some((entry) => entry.key === fileKey(file))) continue;
        if (next.length >= MAX_CHECKIN_FILES) {
          refused.push(`en fazla ${MAX_CHECKIN_FILES} dosya eklenebilir`);
          break;
        }
        next.push({ key: fileKey(file), file, mimeType });
      }
      if (refused.length > 0) showToast(`Eklenmedi — ${refused.join('; ')}.`, 'danger');
      return next;
    });
  }, []);

  return {
    files,
    max: MAX_CHECKIN_FILES,
    add,
    remove: (key: string) => setFiles((current) => current.filter((entry) => entry.key !== key)),
    clear: () => setFiles([]),
  };
}

export type CheckinFilesController = ReturnType<typeof useCheckinFiles>;
