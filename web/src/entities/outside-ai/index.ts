export { outsideAiRepository, type StartedHandoff } from './data/outside-ai.repository';
export {
  type ClaudeBoard,
  type ClaudeBoardSection,
  type ClaudeBoardVersion,
  handoffLaunch,
  handoffPrompt,
  type HandoffRef,
  type HandoffStatus,
  MCP_SERVER_URL,
  OUTSIDE_AI_KINDS,
  OUTSIDE_AI_LABEL,
  type OutsideAiKind,
  outsideAiKindOf,
  outsideAiName,
  outsideButtonLabel,
  type OutsideConnection,
  type OutsideHandoff,
  type PendingGrant,
  seenLabel,
  setupGuides,
  type SetupGuide,
  type StudentQuestion,
  taggedRefs,
} from './domain/outside-ai';
export {
  outsideAiKeys,
  useAnswerStudentQuestion,
  useClaudeBoard,
  useClaudeBoardVersions,
  useOutsideConnections,
  useOutsideHandoffs,
  usePendingGrants,
  useRemoveConnection,
  useRenameConnection,
  useSetConnectionWrite,
  useStudentQuestions,
} from './model/outside-ai.queries';
export { type HandoffAsk, type HandoffSent, useHandoff } from './model/useHandoff';
export { type OutsideLiveEvent, toLiveEvent, useOutsideLiveEvents } from './model/useOutsideLive';
export { startOutsideAi, useOutsideAiStore } from './model/outside-ai.store';
export { OutsideAiButton, type OutsideAiButtonProps, OutsideAiDialogHost, OutsideAiGlyph } from './ui/OutsideAi';
