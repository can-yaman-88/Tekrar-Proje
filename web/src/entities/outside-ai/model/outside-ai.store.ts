import { queryClient } from '@shared/api/query';
import { create } from 'zustand';
import { handoffLaunch, type OutsideConnection } from '../domain/outside-ai';
import type { HandoffAsk } from './useHandoff';

/** The query the connections are cached under (outsideAiKeys.connections()). */
const CONNECTIONS_KEY = ['outside-ai', 'connections'] as const;

interface OutsideAiState {
  /** The question on its way to an outside AI; null while the dialog is closed. */
  ask: HandoffAsk | null;
  /** The one AI connected, picked in the click itself. */
  picked: OutsideConnection | null;
  /** The tab opened in that click for an AI with a web app, pointed at it once the code is known. */
  tab: Window | null;
  close: () => void;
}

export const useOutsideAiStore = create<OutsideAiState>()((set) => ({
  ask: null,
  picked: null,
  tab: null,
  close: () => set({ ask: null, picked: null, tab: null }),
}));

/**
 * "Dış yapay zekâyla çalış" from any button or menu item: the one dialog
 * (OutsideAiDialogHost, in the app's frame) takes it from here. Called in
 * the click: with one AI connected there is nothing to choose, and the AI's
 * tab is opened now — a tab opened after the request returns would be
 * blocked as a pop-up.
 */
export function startOutsideAi(ask: HandoffAsk): void {
  const connections = queryClient.getQueryData<OutsideConnection[]>(CONNECTIONS_KEY);
  const only = connections?.length === 1 ? (connections.at(0) ?? null) : null;
  const tab = only && handoffLaunch(only.kind, '').url !== null ? window.open('about:blank', '_blank') : null;
  useOutsideAiStore.setState({ ask, picked: only, tab });
}
