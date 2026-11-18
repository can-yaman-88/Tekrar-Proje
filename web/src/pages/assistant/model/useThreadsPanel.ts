import { isBoolean, localStore } from '@shared/lib/storage';
import { useCallback, useState } from 'react';

const HIDDEN_KEY = 'tekrar.assistant.threads-hidden';

/**
 * The conversation list beside the chat, as other assistants have it: the
 * student shows or hides it, and this browser remembers which. Hidden, a thin
 * rail keeps "show the list", "new chat" and "search" one click away.
 *
 * Where the layout has no room for the list — a narrow screen, or a wide one
 * with the canvas open below 2xl — it is opened by hand (`drawer`): over the
 * chat on a phone, beside the canvas on a desk. Opening the canvas, or
 * picking a conversation, closes that again.
 */
export function useThreadsPanel(canvasOpen: boolean, threadId: string | null) {
  const [hidden, setHiddenState] = useState(() => localStore.get(HIDDEN_KEY, false, isBoolean));
  const [drawer, setDrawer] = useState(false);
  /** Bumped to put the cursor in the list's search box once it shows. */
  const [searchFocus, setSearchFocus] = useState(0);

  const [seen, setSeen] = useState({ canvasOpen, threadId });
  if (seen.canvasOpen !== canvasOpen || seen.threadId !== threadId) {
    setSeen({ canvasOpen, threadId });
    if (drawer && (canvasOpen || seen.threadId !== threadId)) setDrawer(false);
  }

  const setHidden = useCallback((value: boolean) => {
    setHiddenState(value);
    localStore.set(HIDDEN_KEY, value);
  }, []);

  return {
    /** The student's choice on a wide screen. */
    hidden,
    /** Opened by hand where the layout would not show it. */
    drawer,
    hide: () => {
      setHidden(true);
      setDrawer(false);
    },
    show: ({ search = false }: { search?: boolean } = {}) => {
      setHidden(false);
      // Beside an open canvas the list only fits when asked for.
      if (canvasOpen) setDrawer(true);
      if (search) setSearchFocus((count) => count + 1);
    },
    toggleDrawer: () => setDrawer((open) => !open),
    closeDrawer: () => setDrawer(false),
    searchFocus,
  };
}

export type ThreadsPanel = ReturnType<typeof useThreadsPanel>;
