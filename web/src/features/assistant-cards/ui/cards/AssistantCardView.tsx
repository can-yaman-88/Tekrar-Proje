import type { AssistantCard } from '@contracts/assistant.contract';
import { CardDraftsCardView } from './CardDraftsCardView';
import { ExamScopePickerCardView, ExamScopeSetCardView } from './ExamScopeCards';
import {
  ChangeSetCardView,
  FilesFiledCardView,
  MasChangeSetCardView,
  MemoryUpdatesCardView,
  QuickRepliesView,
  ResearchCardView,
  WeakSpotsCardView,
  WebSourcesCardView,
  WorkloadGapCardView,
} from './MiscCards';
import { MistakeProposalsCardView } from './MistakeProposalsCardView';
import { PlanDiffCardView } from './PlanDiffCardView';
import { TelemetryCardView } from './TelemetryCardView';

/** One card of an answer, drawn by its type. */
export function AssistantCardView({
  messageId,
  card,
  hasReport,
  createdAt,
}: {
  messageId: string;
  card: AssistantCard;
  hasReport: boolean;
  createdAt?: string;
}) {
  switch (card.type) {
    case 'exam_scope_picker':
      return <ExamScopePickerCardView messageId={messageId} card={card} />;
    case 'exam_scope_set':
      return <ExamScopeSetCardView messageId={messageId} card={card} />;
    case 'plan_diff':
      return <PlanDiffCardView messageId={messageId} card={card} createdAt={createdAt} />;
    case 'telemetry':
      return <TelemetryCardView card={card} />;
    case 'weak_spots':
      return <WeakSpotsCardView card={card} />;
    case 'workload_gap':
      return <WorkloadGapCardView card={card} />;
    case 'change_set':
      return <ChangeSetCardView messageId={messageId} card={card} createdAt={createdAt} />;
    case 'quick_replies':
      return <QuickRepliesView card={card} />;
    case 'research':
      return <ResearchCardView messageId={messageId} card={card} hasReport={hasReport} />;
    case 'web_sources':
      return <WebSourcesCardView card={card} />;
    case 'files_filed':
      return <FilesFiledCardView card={card} />;
    case 'memory_updates':
      return <MemoryUpdatesCardView card={card} />;
    case 'card_drafts':
      return <CardDraftsCardView messageId={messageId} card={card} createdAt={createdAt} />;
    case 'mistake_proposals':
      return <MistakeProposalsCardView messageId={messageId} card={card} createdAt={createdAt} />;
    case 'mas_change_set':
      return <MasChangeSetCardView card={card} />;
  }
}
