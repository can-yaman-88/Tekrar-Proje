import type { AssistantCapabilities, AssistantCitation, AssistantIntent, CanvasTab, CardOp } from '@contracts/assistant.contract';
import type { IsoDate } from '@contracts/enums.contract';
import type { MentionOption } from '@entities/assistant';
import { createContext, useContext } from 'react';

/** A question handed to the composer: put in the box, or sent at once. */
export interface AskInput {
  text: string;
  intent?: AssistantIntent;
  needs?: keyof AssistantCapabilities | null;
  /** Needs the student's state: "📋 Durumu gönder" is turned on for it. */
  state?: boolean;
  /** Rows the question points at, as if picked with @. */
  refs?: MentionOption[];
  send?: boolean;
}

/** What the conversation's buttons do; the page provides it, every card reads it. */
export interface ChatActions {
  threadId: string;
  today: IsoDate;
  /** The task the conversation was opened from ("Asistanla çalış"): where a kept answer goes first. */
  linkedTask?: { id: string; title: string; topicId: string | null } | null;
  /** An answer is being written: buttons that would start another wait. */
  busy: boolean;
  /** "messageId:cardId:op" of the button whose request is on its way. */
  pendingCardOp: string | null;
  cardAction: (messageId: string, cardId: string, op: CardOp, selectedIds?: string[]) => void;
  /** Sends a question at once (a quick reply, a starter card), or puts it in the box. */
  ask: (input: AskInput) => void;
  /** The exam-scope card answered: sent with the next question. */
  answerExamScope: (answer: { messageId: string; cardId: string; topicIds: string[]; currentWeek: number | null; summary: string }) => void;
  openCanvas: (messageId: string, tab?: CanvasTab) => void;
  /** A document of an answer, full size over the chat (center peek). */
  openDocument: (messageId: string) => void;
  /** A live quiz of an answer, full size over the chat (center peek). */
  openQuiz: (messageId: string) => void;
  openMemory: (tab: 'rules' | 'memories') => void;
  openCitation: (citation: AssistantCitation) => void;
}

export const ChatActionsContext = createContext<ChatActions | null>(null);

export function useChatActions(): ChatActions {
  const actions = useContext(ChatActionsContext);
  if (!actions) throw new Error('useChatActions must be used inside ChatActionsContext');
  return actions;
}

export const cardOpKey = (messageId: string, cardId: string, op: CardOp): string => `${messageId}:${cardId}:${op}`;
