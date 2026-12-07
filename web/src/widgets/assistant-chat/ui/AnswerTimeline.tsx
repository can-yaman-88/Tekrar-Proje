import type { AssistantCard, AssistantTraceStep, ToolTraceEntry } from '@contracts/assistant.contract';
import { answerTimeline, type AnswerTimelineItem, durationLabel } from '@entities/assistant';
import { AssistantCardView } from '@features/assistant-cards';
import { cn } from '@shared/lib/cn';
import { Spinner } from '@shared/ui';
import {
  StickyNote,
  Activity,
  BookMarked,
  Brain,
  CalendarRange,
  ChevronDown,
  CircleCheck,
  CircleDashed,
  CircleX,
  Database,
  FileText,
  Files,
  Globe,
  Layers,
  ListChecks,
  type LucideIcon,
  Microscope,
  NotebookPen,
  Plug,
  ScrollText,
  Search,
  ScanText,
  Sparkles,
  TriangleAlert,
  Wand2,
} from 'lucide-react';
import { useState } from 'react';

const TOOL_ICON: Record<AssistantTraceStep, LucideIcon> = {
  context: Database,
  scan_files: ScanText,
  model: Brain,
  get_student_telemetry: Activity,
  read_note: StickyNote,
  request_exam_scope: ListChecks,
  update_exam_topics: ListChecks,
  set_term_week: CalendarRange,
  preview_study_plan: CalendarRange,
  execute_task_mutations: Wand2,
  manage_mistakes: BookMarked,
  manage_standing_directives: ScrollText,
  manage_memories: Sparkles,
  file_chat_files: Files,
  web_search: Search,
  read_url: Globe,
  deep_research: Microscope,
  generate_material: FileText,
  generate_cards: Layers,
  feynman_review: NotebookPen,
  call_mcp_tool: Plug,
};

type Block = { kind: 'steps'; entries: ToolTraceEntry[] } | { kind: 'card'; card: AssistantCard };

/** Steps that follow one another share one rail; a card breaks it. */
function blocksOf(items: readonly AnswerTimelineItem[]): Block[] {
  const blocks: Block[] = [];
  for (const item of items) {
    const last = blocks.at(-1);
    if (item.kind === 'card') blocks.push(item);
    else if (last?.kind === 'steps') last.entries.push(item.entry);
    else blocks.push({ kind: 'steps', entries: [item.entry] });
  }
  return blocks;
}

// The server writes a running step's time so far every few seconds: whole seconds read calmer.
const elapsed = (entry: ToolTraceEntry) =>
  entry.status === 'running' && entry.ms !== null ? durationLabel(Math.round(entry.ms / 1000) * 1000) : durationLabel(entry.ms);

function StepLine({ entry }: { entry: ToolTraceEntry }) {
  const Icon = TOOL_ICON[entry.tool];
  return (
    <li className="flex items-start gap-2 text-xs animate-fade-in">
      <span className="mt-px shrink-0">
        {entry.status === 'running' ? (
          <Spinner className="size-3.5 text-primary" />
        ) : entry.status === 'failed' ? (
          <CircleX className="size-3.5 text-danger" aria-label="başarısız" />
        ) : entry.status === 'skipped' ? (
          <CircleDashed className="size-3.5 text-fg-subtle" aria-label="atlandı" />
        ) : entry.tone === 'warning' ? (
          <TriangleAlert className="size-3.5 text-warning" aria-label="uyarı" />
        ) : (
          <CircleCheck className="size-3.5 text-success" aria-label="tamam" />
        )}
      </span>
      <Icon className="mt-px size-3.5 shrink-0 text-fg-subtle" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className={cn('text-fg', entry.status === 'running' && 'font-medium')}>{entry.label}</span>
        {entry.detail ? <span className={cn('block', entry.status === 'failed' ? 'text-danger' : 'text-fg-muted')}>{entry.detail}</span> : null}
        {entry.refs.length > 0 ? (
          <span className="mt-0.5 flex flex-wrap gap-1">
            {entry.refs.slice(0, 12).map((ref) => (
              <span key={ref} className="rounded bg-surface px-1 text-[10px] font-medium text-fg-muted ring-1 ring-border">
                {ref}
              </span>
            ))}
          </span>
        ) : null}
      </span>
      <span className="shrink-0 text-fg-subtle tabular-nums">{elapsed(entry)}</span>
    </li>
  );
}

/**
 * The answer as it happened: every step it took, oldest on top, and right
 * under a step the cards it found. While the answer is written the steps stay
 * open and the newest one — "Model düşünüyor (adım 2) · 12 sn" — is the bottom
 * line, so the thinking moves down with the answer. Once written, the steps
 * fold into one line on top; the cards stay where they came.
 */
export function AnswerTimeline({
  messageId,
  trace,
  cards,
  live,
  hasReport,
  createdAt,
}: {
  messageId: string;
  trace: ToolTraceEntry[];
  cards: AssistantCard[];
  live: boolean;
  hasReport: boolean;
  createdAt?: string;
}) {
  const [open, setOpen] = useState(false);
  const showSteps = live || open;
  const blocks = blocksOf(answerTimeline(trace, cards));
  const totalMs = trace.reduce((sum, entry) => sum + (entry.ms ?? 0), 0);
  const tools = trace.filter((entry) => entry.tool !== 'model' && entry.tool !== 'context').length;
  const failed = trace.filter((entry) => entry.status === 'failed').length;
  const running = trace.some((entry) => entry.status === 'running');
  // "Mini sınav yazılamadı: konu etiketlenmemiş" — something asked for that did not happen stays in view when the steps fold.
  const warnings = showSteps ? [] : trace.filter((entry) => entry.tone === 'warning' && entry.status === 'done');

  return (
    <>
      {!live && trace.length > 0 ? (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="-ml-2 flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs font-medium text-fg-muted hover:bg-surface-hover hover:text-fg"
        >
          <Brain className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">
            Düşünme süreci · {tools} araç · {durationLabel(totalMs)}
            {failed > 0 ? <span className="ml-1.5 text-danger">· {failed} hata</span> : null}
          </span>
          <ChevronDown className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      ) : null}

      {warnings.map((entry, index) => (
        <p key={`warning:${entry.id}:${index}`} role="note" className="flex items-start gap-2 rounded-lg bg-warning-muted px-2.5 py-2 text-xs">
          <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0">
            <span className="font-medium text-fg">{entry.label}</span>
            {entry.detail ? <span className="block text-fg-muted">{entry.detail}</span> : null}
          </span>
        </p>
      ))}

      {blocks.map((block, index) =>
        block.kind === 'card' ? (
          <AssistantCardView key={`card:${block.card.id}`} messageId={messageId} card={block.card} hasReport={hasReport} createdAt={createdAt} />
        ) : showSteps ? (
          <ol key={`steps:${index}`} className="ml-1.5 space-y-1.5 border-l border-border py-0.5 pl-3.5">
            {block.entries.map((entry, line) => (
              // A step's id is unique within the answer; answers written before that was so may repeat one.
              <StepLine key={`${entry.id}:${line}`} entry={entry} />
            ))}
          </ol>
        ) : null,
      )}

      {/* Between two steps nothing runs: the answer is still being thought about, at its bottom. */}
      {live && !running ? (
        <p className="flex items-center gap-2 pl-0.5 text-xs font-medium text-fg-muted" aria-live="polite">
          <Spinner className="size-3.5 text-primary" />
          Düşünüyor…
        </p>
      ) : null}
    </>
  );
}
