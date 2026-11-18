export { outsideAiRepository, type StartedHandoff } from './data/outside-ai.repository';
export {
  handoffLaunch,
  handoffPrompt,
  type HandoffRef,
  MCP_SERVER_URL,
  OUTSIDE_AI_KINDS,
  OUTSIDE_AI_LABEL,
  type OutsideAiKind,
  outsideAiKindOf,
  outsideAiName,
  outsideButtonLabel,
  type OutsideConnection,
  type PendingGrant,
  seenLabel,
  setupGuides,
  type SetupGuide,
  taggedRefs,
} from './domain/outside-ai';
export {
  outsideAiKeys,
  usePendingGrants,
  useOutsideConnections,
  useRemoveConnection,
  useRenameConnection,
  useSetConnectionWrite,
} from './model/outside-ai.queries';
export { type HandoffAsk, type HandoffSent, useHandoff } from './model/useHandoff';
export { type OutsideLiveEvent, toLiveEvent, useOutsideLiveEvents } from './model/useOutsideLive';
export { startOutsideAi, useOutsideAiStore } from './model/outside-ai.store';
export { OutsideAiButton, type OutsideAiButtonProps, OutsideAiDialogHost, OutsideAiGlyph } from './ui/OutsideAi';
