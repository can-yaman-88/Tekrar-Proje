import { useCallback, useEffect, useRef, useState } from 'react';

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'failed';

/**
 * Text kept as it is typed: written a moment after the last keystroke, and
 * at once when the field loses focus or the screen goes away. `loaded` is
 * the stored text (null until it is known); a newer stored text replaces the
 * field only while nothing is waiting to be written.
 */
export function useAutosave(loaded: string | null, save: (text: string) => Promise<unknown>, delayMs = 800) {
  const [text, setText] = useState(loaded ?? '');
  const [state, setState] = useState<SaveState>('idle');
  const stored = useRef(loaded ?? '');
  const latest = useRef(loaded ?? '');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  useEffect(() => {
    if (loaded === null) return;
    if (latest.current === stored.current && loaded !== stored.current) {
      stored.current = loaded;
      latest.current = loaded;
      setText(loaded);
    } else if (latest.current === stored.current) {
      stored.current = loaded;
    }
  }, [loaded]);

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const value = latest.current;
    if (value === stored.current) return;
    setState('saving');
    saveRef.current(value).then(
      () => {
        stored.current = value;
        setState(latest.current === value ? 'saved' : 'dirty');
      },
      () => setState('failed'),
    );
  }, []);

  const change = useCallback(
    (value: string) => {
      latest.current = value;
      setText(value);
      setState('dirty');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, delayMs);
    },
    [delayMs, flush],
  );

  // Leaving the screen writes what is left.
  useEffect(() => () => flush(), [flush]);

  return { text, change, flush, state };
}
