import { attachmentRepository } from '@entities/attachment';
import { selectUserId, useSessionStore } from '@entities/session';
import { onlineManager } from '@tanstack/react-query';
import { useEffect } from 'react';

/**
 * Files of deleted attachments — deleted on another device, or along with a
 * topic or a course — are removed from storage once signed in, and again
 * whenever the tab comes back to the front. Storage cannot be emptied from
 * SQL, so the database lists them (storage_trash) and the app clears them.
 */
export function useAttachmentTrash(): void {
  const userId = useSessionStore(selectUserId);

  useEffect(() => {
    if (userId === null) return;
    const drain = () => {
      if (onlineManager.isOnline()) void attachmentRepository.drainTrash().catch(() => undefined);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') drain();
    };
    drain();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId]);
}
