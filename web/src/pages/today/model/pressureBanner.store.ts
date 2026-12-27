import type { IsoDate } from '@contracts/enums.contract';
import { localStore } from '@shared/lib/storage';
import { create } from 'zustand';

const HIDDEN_KEY = 'tekrar.pressure-banner.hidden-on';

const isDateOrNull = (value: unknown): value is IsoDate | null =>
  value === null || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value));

interface PressureBannerState {
  /** The day the student said "bugün için kapat"; tomorrow it is back. */
  hiddenOn: IsoDate | null;
  hideFor: (today: IsoDate) => void;
}

/** The deadline warning's own small memory, kept in this browser. */
export const usePressureBanner = create<PressureBannerState>()((set) => ({
  hiddenOn: localStore.get<IsoDate | null>(HIDDEN_KEY, null, isDateOrNull),
  hideFor: (today) => {
    localStore.set(HIDDEN_KEY, today);
    set({ hiddenOn: today });
  },
}));
