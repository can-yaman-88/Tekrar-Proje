import type { IsoDate } from '@contracts/enums.contract';
import { isBoolean, localStore } from '@shared/lib/storage';
import { create } from 'zustand';

const HIDDEN_KEY = 'tekrar.pressure-banner.hidden-on';
const EXPANDED_KEY = 'tekrar.pressure-banner.expanded';

const isDateOrNull = (value: unknown): value is IsoDate | null =>
  value === null || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value));

interface PressureBannerState {
  /** The day the student said "bugün için kapat"; tomorrow it is back. */
  hiddenOn: IsoDate | null;
  expanded: boolean;
  toggle: () => void;
  hideFor: (today: IsoDate) => void;
}

/** The deadline warning's own small memory, kept in this browser. */
export const usePressureBanner = create<PressureBannerState>()((set, get) => ({
  hiddenOn: localStore.get<IsoDate | null>(HIDDEN_KEY, null, isDateOrNull),
  expanded: localStore.get(EXPANDED_KEY, true, isBoolean),
  toggle: () => {
    const expanded = !get().expanded;
    localStore.set(EXPANDED_KEY, expanded);
    set({ expanded });
  },
  hideFor: (today) => {
    localStore.set(HIDDEN_KEY, today);
    set({ hiddenOn: today });
  },
}));
