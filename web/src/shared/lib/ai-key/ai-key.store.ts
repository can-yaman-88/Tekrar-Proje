import { create } from 'zustand';

interface AiKeyState {
  /** Something the student pressed needs the AI and the account has no key. */
  needed: boolean;
  /** What the server said, so the same words are not shown twice. */
  message: string | null;
  close: () => void;
}

/** The one place the AI key is asked for: opened by the feature that needed it, never before. */
export const useAiKeyStore = create<AiKeyState>()((set) => ({
  needed: false,
  message: null,
  close: () => set({ needed: false, message: null }),
}));

export const askForAiKey = (message: string | null = null): void => useAiKeyStore.setState({ needed: true, message });
