// What every tool works with: the student's clients, the answer being
// written, the handles, the snapshot the model was shown.
import type { ChangeEventActor } from '../../_shared/change-events.ts';
import type { AssistantInvalidation } from '../../_shared/contracts/assistant.contract.ts';
import type { IsoDate } from '../../_shared/contracts/enums.contract.ts';
import type { Env } from '../../_shared/env.ts';
import type { Logger } from '../../_shared/http.ts';
import type { TypedClient } from '../../_shared/supabase.ts';
import type { ImagePart } from '../../_shared/llm/index.ts';
import type { UserLlmSettings } from '../../_shared/user-model.ts';
import type { AnswerWriter } from '../answer.ts';
import type { ThreadHandles } from '../handles.ts';
import type { HistoryTurn, PromptDocument } from '../prompt.ts';
import type { SnapshotRepository, StudentSnapshot } from '../snapshot.ts';
import type { WebSourceBook } from './web.ts';
import type { OutsideWriter } from './writer.ts';

/** Model calls the tools made besides the conversation's own steps, for the telemetry bar. */
export interface ModelMeter {
  calls: number;
  outputTokens: number;
  ms: number;
}

export interface ToolContext {
  /** Service role: writes, always filtered by userId. */
  service: TypedClient;
  /** The caller's JWT: reads, and the RPCs that check auth.uid() themselves. */
  user: TypedClient;
  userId: string;
  env: Env;
  log: Logger;
  settings: UserLlmSettings;
  /** The student's own date: every daysAhead counts from it. */
  today: IsoDate;
  handles: ThreadHandles;
  snapshot: StudentSnapshot;
  repo: SnapshotRepository;
  answer: AnswerWriter;
  /** Epoch ms by which this worker's part of the answer must be done. */
  deadline: number;
  /**
   * Whether the answer can go on on a fresh worker after the step at hand:
   * then a writer may spend this worker's time, and what follows gets the
   * next one's (relay.ts).
   */
  canHandOn: () => boolean;
  /** Query families this answer changed, for the app to refresh. */
  invalidate: Set<AssistantInvalidation>;
  /** The question as the student wrote it, and the pictures it carried. */
  question: string;
  /** The branch so far, oldest first: "bunu karta çevir" means the last answer here. */
  history: readonly HistoryTurn[];
  images: readonly ImagePart[];
  /** The text of the files the question carries or points at (F, E): what "bu dosyadan" means. */
  documents: readonly PromptDocument[];
  /** Web sources found so far in this answer: W1, W2… */
  web: WebSourceBook;
  meter: ModelMeter;
  /**
   * Set when an outside AI (mcp-server) is the one writing: the writers take
   * its draft instead of calling a model (writer.ts). Absent for Tekrar's
   * own assistant.
   */
  outside?: OutsideWriter;
  /** Optional permanent pattern-handle resolver (O<8hex> → UUID), supplied by MCP sessions. */
  patternOf?: (handle: string) => { code: string; id: string } | null;
  /** Actor writing rows from this tool call (defaults to 'tekrar_assistant'). */
  actor?: ChangeEventActor;
  /** Assistant message id owning this tool call, when persisted (used by feynman_reviews). */
  answerId?: string | null;
}

/** "~2 sa 10 dk", "45 dk": durations as the student reads them. */
export function minutesLabel(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  if (hours === 0) return `${rest} dk`;
  return rest === 0 ? `${hours} sa` : `${hours} sa ${rest} dk`;
}

/** A failed side step never takes the answer down; it is said in the trace and to the model instead. */
export function describeFailure(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300);
  return String(error).slice(0, 300);
}
