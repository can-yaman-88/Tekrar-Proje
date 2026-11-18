import type { AssistantCitation } from '@contracts/assistant.contract';
import { REF_VISUAL } from '@entities/assistant';
import { cn } from '@shared/lib/cn';
import { ExternalLink } from 'lucide-react';
import { useId, useState } from 'react';
import { useChatActions } from '../model/chatActions';

const KIND_ACTION: Partial<Record<AssistantCitation['kind'], string>> = {
  topic: 'Konuya git',
  task: 'Göreve git',
  exam: 'Sınav moduna git',
  course: 'Derse ait konular',
  mistake: 'Hata defterinde aç',
  attachment: 'Eki konunun sayfasında aç',
  file: 'Sohbetteki dosya',
  directive: 'Kalıcı kurallarda aç',
  memory: 'Hafızada aç',
  web: 'Kaynağı yeni sekmede aç',
  note: 'Notu aç',
  quiz: 'Sınavı ve notlarını aç',
};

/**
 * "[K4]" in an answer: a badge with the row's own name. Hovering shows where
 * it sits; a click opens it — the topic, the task, the exam, the web page.
 */
export function CitationBadge({ refName, citation }: { refName: string; citation: AssistantCitation | undefined }) {
  const actions = useChatActions();
  const [open, setOpen] = useState(false);
  const tipId = useId();
  if (!citation) return <span className="text-fg-subtle">[{refName}]</span>;
  const visual = REF_VISUAL[citation.kind];
  const Icon = visual.icon;
  // Short enough that two badges share a line in a narrow column; the hover card has the whole name.
  const label = citation.label.length > 28 ? `${citation.label.slice(0, 27).trimEnd()}…` : citation.label;

  return (
    <span className="relative inline-block align-baseline" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-describedby={open ? tipId : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => actions.openCitation(citation)}
        // One line, always: the answer's own overflow-wrap:anywhere would
        // otherwise break "T26" into "T2 / 6" and stand the badge two lines tall.
        // Baseline-aligned through the handle, so it sits on the text's line.
        className={cn(
          'mx-0.5 inline-flex max-w-[17rem] items-baseline gap-1 rounded-md px-1.5 py-px align-baseline text-[0.82em] leading-snug font-medium whitespace-nowrap [overflow-wrap:normal] transition-shadow hover:ring-2 hover:ring-primary/25',
          visual.tone,
        )}
      >
        <Icon className="size-3 shrink-0 self-center" aria-hidden />
        <span className="shrink-0 font-semibold">{citation.ref}</span>
        <span className="min-w-0 truncate font-normal opacity-90">{label}</span>
      </button>
      {open ? (
        <span
          id={tipId}
          role="tooltip"
          className="absolute bottom-full left-0 z-40 mb-1.5 block w-72 animate-fade-in rounded-xl border border-border bg-surface p-3 text-left whitespace-normal shadow-raised"
        >
          <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase">
            <Icon className="size-3" aria-hidden /> {visual.label} · {citation.ref}
          </span>
          <span className="mt-1 block text-sm font-medium text-fg">{citation.label}</span>
          {citation.detail ? <span className="mt-0.5 block text-xs text-fg-muted">{citation.detail}</span> : null}
          {citation.url ? <span className="mt-1 block truncate text-xs text-primary">{citation.url}</span> : null}
          <span className="mt-2 flex items-center gap-1 text-xs text-fg-subtle">
            <ExternalLink className="size-3" aria-hidden /> {KIND_ACTION[citation.kind] ?? 'Aç'}
          </span>
        </span>
      ) : null}
    </span>
  );
}
