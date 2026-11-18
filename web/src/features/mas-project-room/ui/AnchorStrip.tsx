import { MAS_ANCHOR_MAX } from '@contracts/mas.contract';
import { useUpdateMasProject, type MasProject } from '@entities/mas';
import { cn } from '@shared/lib/cn';
import { formatShortDate, localDateOf, useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button } from '@shared/ui';
import { AlarmClock, MapPin, Play, Snowflake, Sun } from 'lucide-react';
import { type KeyboardEvent, useState } from 'react';

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

/**
 * Bağlam çapası: two lines at the top of a project — where the student left
 * off, and the first fifteen minutes of the next sitting — each edited where
 * it stands. Beside them "❄️ Dondur", or, while it sleeps, "Uyandır".
 */
export function AnchorStrip({
  project,
  onFreeze,
  onWake,
  busy = false,
}: {
  project: MasProject;
  onFreeze: () => void;
  onWake: () => void;
  busy?: boolean;
}) {
  const today = useToday();
  const update = useUpdateMasProject();
  const save = (changes: { anchorLast?: string; anchorNext?: string }) => update.mutate({ id: project.id, changes }, { onError });
  const paused = project.status === 'paused';
  const due = paused && project.pausedUntil !== null && project.pausedUntil < today;

  return (
    <section aria-label="Bağlam çapası" className="neon-panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <span className="font-mono text-[11px] tracking-[0.25em] text-fg-subtle uppercase">Bağlam çapası</span>
        {project.anchorUpdatedAt ? (
          <span className="font-mono text-[11px] text-fg-subtle">· {formatShortDate(localDateOf(project.anchorUpdatedAt))}</span>
        ) : null}
        <span className="ml-auto flex items-center gap-2">
          {paused ? (
            <>
              <span className={cn('inline-flex items-center gap-1 text-xs', due ? 'text-warning' : 'text-fg-muted')}>
                {due ? <AlarmClock className="size-3.5" aria-hidden /> : <Snowflake className="size-3.5" aria-hidden />}
                {due ? 'Uyanma zamanı geldi' : project.pausedUntil ? `${formatShortDate(project.pausedUntil)} tarihine kadar uykuda` : 'Uykuda'}
              </span>
              <Button size="sm" variant={due ? 'primary' : 'secondary'} icon={Sun} onClick={onWake} loading={busy}>
                Uyandır
              </Button>
            </>
          ) : project.status === 'active' ? (
            <Button size="sm" variant="ghost" icon={Snowflake} onClick={onFreeze} loading={busy}>
              Sınav haftası için dondur
            </Button>
          ) : null}
        </span>
      </div>
      <dl className="divide-y divide-border font-mono">
        <AnchorLine
          icon={MapPin}
          label="Son bıraktığım yer"
          value={project.anchorLast}
          placeholder="Projeyi bıraktığında nerede kaldığını tek cümleyle yaz."
          onSave={(anchorLast) => save({ anchorLast })}
        />
        <AnchorLine
          icon={Play}
          label="Sıradaki ilk 15 dakika"
          value={project.anchorNext}
          placeholder="Döndüğünde ilk ne yapacaksın? (ör. session.test.ts'i açıp iki senaryo yaz)"
          onSave={(anchorNext) => save({ anchorNext })}
          strong
        />
      </dl>
    </section>
  );
}

function AnchorLine({
  icon: Icon,
  label,
  value,
  placeholder,
  onSave,
  strong = false,
}: {
  icon: typeof MapPin;
  label: string;
  value: string | null;
  placeholder: string;
  onSave: (text: string) => void;
  strong?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const editing = draft !== null;
  const commit = () => {
    if (draft !== null && draft.trim() !== (value ?? '')) onSave(draft);
    setDraft(null);
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setDraft(null);
    }
  };
  return (
    <div className="flex gap-3 px-4 py-3">
      <Icon className={cn('mt-0.5 size-4 shrink-0', strong ? 'text-primary' : 'text-fg-subtle')} aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <dt className="text-[11px] tracking-[0.2em] text-fg-subtle uppercase">{label}</dt>
        <dd>
          {editing ? (
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commit}
              onKeyDown={onKey}
              maxLength={MAS_ANCHOR_MAX}
              rows={2}
              aria-label={label}
              autoFocus
              className="w-full resize-y rounded-md border border-primary bg-background/70 px-2 py-1.5 text-sm text-fg focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => setDraft(value ?? '')}
              className={cn(
                'w-full rounded-md px-1 py-0.5 text-left text-sm transition-colors hover:bg-surface-hover',
                value ? (strong ? 'text-primary neon-text' : 'text-fg') : 'text-fg-subtle italic',
              )}
            >
              {value ?? placeholder}
            </button>
          )}
        </dd>
      </div>
    </div>
  );
}
