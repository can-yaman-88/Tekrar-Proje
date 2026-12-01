import { parseQuickTask } from '@domain/mas-day';
import { formatMinutes } from '@shared/lib/date';
import { CornerDownLeft, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { DayPlannerModel } from '../model/useDayPlanner';

/** One line, Enter, done: "Market 18:30 45dk !! #ev yarın" — the marks become the task's time, minutes, priority, project and day. */
export function QuickCapture({ vm }: { vm: DayPlannerModel }) {
  const [text, setText] = useState('');
  const parsed = useMemo(() => (text.trim() ? parseQuickTask(text, vm.projects) : null), [text, vm.projects]);
  const project = parsed?.projectId ? vm.projectById.get(parsed.projectId) : undefined;
  const chips = parsed
    ? [
        parsed.startTime ? `🕒 ${parsed.startTime}` : null,
        parsed.minutes ? formatMinutes(parsed.minutes) : null,
        parsed.priority > 0 ? '!'.repeat(parsed.priority) : null,
        project ? `#${project.title}` : null,
        parsed.dayOffset === 1 ? 'yarın' : parsed.dayOffset === 0 && !vm.isToday ? 'bugün' : null,
      ].filter((chip): chip is string => chip !== null)
    : [];
  return (
    <form
      className="neon-panel p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (vm.quickAdd(text)) setText('');
      }}
    >
      <label className="flex items-center gap-2.5">
        <Plus className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="sr-only">Hızlı görev ekle</span>
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={240}
          placeholder={vm.isToday ? 'Bugüne ekle: "Market 18:30 45dk !! #ev"' : 'Bu güne ekle: "Rapor yaz 10:00 1sa !"'}
          className="h-9 min-w-0 flex-1 bg-transparent text-sm text-fg placeholder:text-fg-subtle focus-visible:outline-none"
        />
        <button
          type="submit"
          disabled={!parsed}
          className="inline-flex h-8 items-center gap-1 rounded-lg px-2 font-mono text-xs text-fg-muted hover:bg-surface-hover hover:text-primary disabled:opacity-40"
        >
          <CornerDownLeft className="size-3.5" aria-hidden /> Ekle
        </button>
      </label>
      {chips.length > 0 ? (
        <p className="mt-1.5 flex flex-wrap gap-1.5 pl-6" aria-live="polite">
          {chips.map((chip) => (
            <span key={chip} className="rounded-full bg-primary-muted px-2 py-0.5 font-mono text-[11px] text-primary">
              {chip}
            </span>
          ))}
        </p>
      ) : (
        <p className="mt-1 pl-6 text-[11px] text-fg-subtle">Saat 18:30 · süre 45dk / 1,5sa · öncelik ! !! !!! · proje #ad · yarın</p>
      )}
    </form>
  );
}
