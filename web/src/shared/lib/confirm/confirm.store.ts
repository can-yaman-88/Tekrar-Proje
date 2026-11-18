import { create } from 'zustand';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** Destructive actions are drawn in red. */
  tone?: 'default' | 'danger';
}

interface PendingConfirm extends ConfirmOptions {
  id: number;
  resolve: (confirmed: boolean) => void;
}

interface ConfirmState {
  current: PendingConfirm | null;
  settle: (id: number, confirmed: boolean) => void;
}

let nextId = 1;

export const useConfirmStore = create<ConfirmState>()((set, get) => ({
  current: null,
  settle: (id, confirmed) => {
    const current = get().current;
    if (current?.id !== id) return;
    set({ current: null });
    current.resolve(confirmed);
  },
}));

/**
 * Asks before doing something that cannot be taken back, and resolves with
 * the answer. One question at a time: a new one answers the old one "no".
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const previous = useConfirmStore.getState().current;
    if (previous) useConfirmStore.getState().settle(previous.id, false);
    useConfirmStore.setState({ current: { ...options, id: nextId++, resolve } });
  });
}
