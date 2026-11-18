import { selectUserId, useSessionStore } from '@entities/session';
import { useEffect, useRef } from 'react';
import { outboxFor, useDebriefOutbox } from './debrief-outbox.store';
import type { RecordDebriefVariables } from './useRecordDebrief';

/**
 * Notes left unsent when the tab closed (offline, or the server down) are
 * sent again once the app opens for the same account — once per sign-in. The
 * notes written in this tab are already in flight and are not touched.
 * Offline, the resend simply waits in the queue like any other write.
 */
export function useDebriefOutboxReplay(send: (note: RecordDebriefVariables) => void): void {
  const userId = useSessionStore(selectUserId);
  const replayedFor = useRef<string | null>(null);
  useEffect(() => {
    if (userId === null || replayedFor.current === userId) return;
    replayedFor.current = userId;
    for (const entry of outboxFor(useDebriefOutbox.getState().entries, userId)) {
      send({ input: entry.input, display: entry.display });
    }
  }, [send, userId]);
}
