import { usePendingMistakeCards, useWriteMistakeCards } from '@entities/card';
import { useModuleOpen, useProfile } from '@entities/profile';
import { showToast } from '@shared/lib/toast';
import { useEffect, useRef, useState } from 'react';

/** At most one automatic run this often: a model call is not free. */
const MIN_GAP_MS = 2 * 60_000;

/**
 * "Otomatik kart": entries that wait for the card writer (a correction was
 * written somewhere — here, in a check-in, by the assistant) are turned into
 * cards in the background, a dozen a call, while the app is open. Mounted
 * once, by the app's frame. A failure stays quiet: the entries keep waiting
 * and the next run tries again.
 */
export function useAutoMistakeCards(): void {
  const profile = useProfile();
  const cardsOpen = useModuleOpen('cards');
  const enabled = cardsOpen && profile.data?.cardsFromMistakes === true;
  const pending = usePendingMistakeCards(enabled);
  const { mutate, isPending } = useWriteMistakeCards({ background: true });
  const lastRun = useRef(0);
  // Bumped when a throttled run is due, so the effect looks again.
  const [tick, setTick] = useState(0);

  const waiting = pending.data ?? 0;
  useEffect(() => {
    if (!enabled || waiting === 0 || isPending) return;
    const wait = lastRun.current + MIN_GAP_MS - Date.now();
    if (wait > 0) {
      const timer = setTimeout(() => setTick((value) => value + 1), wait);
      return () => clearTimeout(timer);
    }
    lastRun.current = Date.now();
    mutate(undefined, {
      onSuccess: (result) => {
        if (result.made > 0) {
          showToast(`Hata defterinden ${result.made} yeni kart: tuzak ve sınır koşulu kartları Kartlar’da.`, 'info');
        }
      },
      onError: (error) => console.warn('auto mistake cards failed', error),
    });
  }, [enabled, waiting, isPending, mutate, tick]);
}
