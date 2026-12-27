import { isBoolean, localStore } from '@shared/lib/storage';
import { useCallback, useState } from 'react';

const COLLAPSED_KEY = 'tekrar.sidebar.collapsed';

/** Whether the desktop sidebar shows icons only; remembered in this browser. */
export function useCollapsed(): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(() => localStore.get(COLLAPSED_KEY, false, isBoolean));
  const toggle = useCallback(() => {
    setCollapsed((current) => {
      localStore.set(COLLAPSED_KEY, !current);
      return !current;
    });
  }, []);
  return [collapsed, toggle];
}
