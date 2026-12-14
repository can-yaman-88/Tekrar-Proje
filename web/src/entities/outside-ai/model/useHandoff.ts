import { outsideConversationPath } from '@shared/config';
import { describeError } from '@shared/lib/errors';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { outsideAiRepository } from '../data/outside-ai.repository';
import { handoffLaunch, handoffPrompt, type HandoffRef, type OutsideConnection } from '../domain/outside-ai';

/** What a hand-off asks: the question as the assistant's link would put it in the box. */
export interface HandoffAsk {
  text: string;
  refs: readonly HandoffRef[];
  needs: 'files' | 'web' | 'write' | null;
}

/** Where a hand-off stands, for the dialog to say. */
export interface HandoffSent {
  connection: OutsideConnection;
  code: string;
  /** The Dış Asistan log of the conversation the AI will write in. */
  threadPath: string;
  /** What went to the clipboard (the question, or a command carrying it). */
  copy: string;
  copied: boolean;
  /** The AI's web app was opened in a new tab. */
  opened: boolean;
  hint: string;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * "Dış yapay zekâyla çalış": the question is kept under a code with its live
 * thread opened, then the AI opens with it — a web app in a new tab with the
 * question typed in, a terminal one with a command on the clipboard.
 *
 * The new tab is opened in the click itself (a tab opened after the request
 * returns would be blocked as a pop-up) and pointed at the AI once the code
 * is known; it closes again if the hand-off cannot be made.
 */
export function useHandoff() {
  const queryClient = useQueryClient();
  const [sent, setSent] = useState<HandoffSent | null>(null);
  const start = useMutation({
    mutationFn: (input: { ask: HandoffAsk; connection: OutsideConnection }) =>
      outsideAiRepository.startHandoff({
        request: input.ask.text,
        refs: input.ask.refs,
        needs: input.ask.needs,
        connectionId: input.connection.id,
      }),
  });

  const send = useCallback(
    (ask: HandoffAsk, connection: OutsideConnection, opened: Window | null = null) => {
      const opensTab = handoffLaunch(connection.kind, '').url !== null;
      const tab = opened ?? (opensTab ? window.open('about:blank', '_blank') : null);
      start.mutate(
        { ask, connection },
        {
          onSuccess: async (handoff) => {
            const prompt = handoffPrompt(handoff.code, ask.text);
            const launch = handoffLaunch(connection.kind, prompt);
            if (tab && launch.url) {
              tab.opener = null;
              tab.location.href = launch.url;
            }
            const copied = await copyText(launch.copy);
            setSent({
              connection,
              code: handoff.code,
              threadPath: outsideConversationPath(handoff.threadId),
              copy: launch.copy,
              copied,
              opened: tab !== null && launch.url !== null,
              hint: launch.hint,
            });
            void queryClient.invalidateQueries({ queryKey: ['assistant', 'threads'] });
          },
          onError: () => tab?.close(),
        },
      );
    },
    [start, queryClient],
  );

  return {
    send,
    sent,
    pending: start.isPending,
    error: start.error ? describeError(start.error).message : null,
    reset: () => {
      setSent(null);
      start.reset();
    },
  };
}
