import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { Pencil } from 'lucide-react';
import { useRef, useState } from 'react';

/** A week's (or a goal's) title: a click opens it for writing, Enter keeps it, Escape leaves it. */
export function InlineTitle({
  value,
  onSave,
  label,
  maxLength,
  className,
}: {
  value: string;
  onSave: (value: string) => void;
  label: string;
  maxLength: number;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // Enter or Escape already decided: the blur that follows the input's removal changes nothing.
  const settled = useRef(false);

  if (draft === null) {
    return (
      <button
        type="button"
        onClick={() => {
          settled.current = false;
          setDraft(value);
        }}
        aria-label={`${label}: ${value} (düzenle)`}
        className={cn('group/edit flex w-full items-start gap-1.5 rounded-md text-left hover:text-primary', className)}
      >
        <span className="min-w-0 flex-1">{value}</span>
        <Pencil className="mt-0.5 size-3 shrink-0 opacity-0 transition-opacity group-hover/edit:opacity-60 group-focus-visible/edit:opacity-60" aria-hidden />
      </button>
    );
  }
  const finish = (keep: boolean) => {
    if (settled.current) return;
    settled.current = true;
    if (keep && draft.trim()) onSave(draft.trim());
    setDraft(null);
  };
  return (
    <input
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      aria-label={label}
      value={draft}
      maxLength={maxLength}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') finish(true);
        if (event.key === 'Escape') finish(false);
      }}
      className={cn(
        'w-full rounded-md border border-primary bg-background px-1.5 py-0.5 text-fg focus-visible:ring-2 focus-visible:ring-primary/35 focus-visible:outline-none',
        className,
      )}
    />
  );
}

/** A week's minutes: shown as "1 sa 50 dk", written as minutes. */
export function InlineMinutes({ value, onSave, label }: { value: number; onSave: (minutes: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const settled = useRef(false);
  if (draft === null) {
    return (
      <button
        type="button"
        onClick={() => {
          settled.current = false;
          setDraft(String(value));
        }}
        aria-label={`${label}: ${formatMinutes(value)} (düzenle)`}
        className="rounded-md font-mono text-fg tabular-nums underline decoration-dotted decoration-fg-subtle underline-offset-4 hover:text-primary"
      >
        {formatMinutes(value)}
      </button>
    );
  }
  const finish = (keep: boolean) => {
    if (settled.current) return;
    settled.current = true;
    const minutes = Math.round(Number(draft) / 5) * 5;
    if (keep && Number.isFinite(minutes) && minutes >= 0 && minutes !== value) onSave(minutes);
    setDraft(null);
  };
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="number"
        min={0}
        step={15}
        autoFocus
        aria-label={`${label} (dakika)`}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') finish(true);
          if (event.key === 'Escape') finish(false);
        }}
        className="h-7 w-20 rounded-md border border-primary bg-background px-1.5 font-mono text-sm text-fg tabular-nums focus-visible:outline-none"
      />
      <span className="text-xs text-fg-subtle">dk</span>
    </span>
  );
}
