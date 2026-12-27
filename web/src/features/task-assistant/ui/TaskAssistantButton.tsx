import { OutsideAiButton } from '@entities/outside-ai';
import { assistantTaskPath } from '@shared/config';
import { ChevronRight, Sparkles } from 'lucide-react';
import { Link } from 'react-router';

/**
 * "Asistanla çalış": a new assistant conversation with this task pointed at
 * (its chip already in the box). Once sent, the conversation is one of the
 * task's attachments.
 */
export function TaskAssistantButton({ taskId }: { taskId: string }) {
  return (
    <div className="space-y-2">
      <Link
      to={assistantTaskPath(taskId)}
      className="flex w-full items-center gap-3 rounded-xl border border-primary/30 bg-primary-muted/40 px-4 py-3 text-left transition-colors hover:border-primary/60 hover:bg-primary-muted"
    >
      <Sparkles className="size-[18px] shrink-0 text-fg-muted" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-primary">Asistanla çalış</span>
        <span className="block text-xs text-fg-muted">Bu görev etiketli yeni bir sohbet açar; sohbet eklerde kalır</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-primary/70" aria-hidden />
      </Link>
      {/* Or with an outside AI over MCP: the task goes with the question, the work shows here live. */}
      <OutsideAiButton text="T1 görevi üzerinde birlikte çalışalım: nereden başlayayım?" refs={{ kind: 'task', id: taskId }} variant="ghost" size="sm" className="w-full" />
    </div>
  );
}
