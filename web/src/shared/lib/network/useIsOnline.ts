import { onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

/** React Query's view of connectivity, which follows the browser's online/offline events. */
export function useIsOnline(): boolean {
  return useSyncExternalStore(
    (onChange) => onlineManager.subscribe(onChange),
    () => onlineManager.isOnline(),
    () => true,
  );
}
