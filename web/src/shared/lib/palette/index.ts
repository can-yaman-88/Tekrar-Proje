import { create } from 'zustand';

interface PaletteState {
  open: boolean;
  setOpen: (open: boolean) => void;
}

/** Whether the command palette (Ctrl/⌘+K) is open: the top bar's search button and the shortcut share it. */
export const usePaletteStore = create<PaletteState>()((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

export const openPalette = (): void => usePaletteStore.getState().setOpen(true);
