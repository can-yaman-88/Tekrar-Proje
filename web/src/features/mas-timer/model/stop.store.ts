import { create } from 'zustand';

/** A session just stopped: "Nerede kaldın?" asks about it once. */
export interface StoppedSession {
  sessionId: string;
  taskId: string | null;
  taskTitle: string;
  projectId: string | null;
  minutes: number;
  estimate: number | null;
}

interface MasTimerUiState {
  stopped: StoppedSession | null;
  /** The clock is on the full screen. */
  fullscreen: boolean;
  ask: (stopped: StoppedSession) => void;
  dismiss: () => void;
  setFullscreen: (open: boolean) => void;
}

/** One question at a time, wherever the clock was stopped (a row, the bar, the full screen). */
export const useMasTimerUi = create<MasTimerUiState>()((set) => ({
  stopped: null,
  fullscreen: false,
  ask: (stopped) => set({ stopped, fullscreen: false }),
  dismiss: () => set({ stopped: null }),
  setFullscreen: (fullscreen) => set({ fullscreen }),
}));
