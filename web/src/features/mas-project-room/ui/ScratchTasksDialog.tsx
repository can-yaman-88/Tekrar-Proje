import type { MasScratchTask } from '@contracts/mas.contract';
import { useCreateMasTasks, type MasProjectPage } from '@entities/mas';
import { cn } from '@shared/lib/cn';
import { formatMinutes } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Dialog } from '@shared/ui';
import { Check, Inbox } from 'lucide-react';
import { useState } from 'react';

interface Row extends MasScratchTask {
  key: string;
  keep: boolean;
}

/**
 * The scratchpad's tasks before they are added: each ticked by default, its
 * title, minutes and page changeable; "Havuza ekle" adds the ticked ones to
 * the project's pool (no day: they take no study time until pulled to one).
 */
export function ScratchTasksDialog({
  projectId,
  pages,
  found,
  onClose,
}: {
  projectId: string;
  pages: readonly MasProjectPage[];
  found: { tasks: MasScratchTask[]; source: 'model' | 'deterministic' } | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={found !== null} onClose={onClose} title="Notlardan çıkan işler" size="md">
      {found ? <ScratchRows key={found.tasks.map((task) => task.title).join('|')} projectId={projectId} pages={pages} found={found} onClose={onClose} /> : null}
    </Dialog>
  );
}

function ScratchRows({
  projectId,
  pages,
  found,
  onClose,
}: {
  projectId: string;
  pages: readonly MasProjectPage[];
  found: { tasks: MasScratchTask[]; source: 'model' | 'deterministic' };
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => found.tasks.map((task, index) => ({ ...task, key: `${index}`, keep: true })));
  const create = useCreateMasTasks();
  const patch = (key: string, changes: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...changes } : row)));
  const kept = rows.filter((row) => row.keep && row.title.trim());
  const minutes = kept.reduce((sum, row) => sum + row.minutes, 0);

  const add = () => {
    create.mutate(
      kept.map((row) => ({
        id: crypto.randomUUID(),
        projectId,
        pageId: row.pageId,
        title: row.title.trim(),
        note: row.note,
        scheduledDate: null,
        dueDate: null,
        estimatedMinutes: row.minutes,
        consumesCapacity: true,
        milestoneId: null,
      })),
      {
        onError: (error) => showToast(`${describeError(error).message} Görevler eklenemedi.`, 'danger'),
        onSuccess: () => showToast(`${kept.length} görev havuza eklendi.`, 'success'),
      },
    );
    onClose();
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">
        {found.source === 'model'
          ? 'Defterindeki notlardan şu işler çıktı. Eklemek istemediklerinin işaretini kaldır; ad, süre ve sayfa değiştirilebilir.'
          : 'Model yanıt vermedi; defterdeki "- [ ]" ve "TODO:" satırları görev olarak alındı.'}
      </p>
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {rows.map((row) => (
          <li key={row.key} className={cn('flex flex-wrap items-start gap-2 px-3 py-2.5', !row.keep && 'opacity-55')}>
            <button
              type="button"
              role="checkbox"
              aria-checked={row.keep}
              aria-label={row.keep ? `${row.title}: ekleme` : `${row.title}: ekle`}
              onClick={() => patch(row.key, { keep: !row.keep })}
              className={cn(
                'mt-1.5 grid size-5 shrink-0 place-items-center rounded-md border transition-colors',
                row.keep ? 'border-primary bg-primary text-on-primary' : 'border-border-strong',
              )}
            >
              {row.keep ? <Check className="size-3.5" aria-hidden /> : null}
            </button>
            <div className="min-w-0 flex-1 space-y-1.5">
              <input
                value={row.title}
                onChange={(event) => patch(row.key, { title: event.target.value })}
                maxLength={200}
                aria-label="Görevin adı"
                className="h-8 w-full rounded-md border border-transparent bg-transparent px-1.5 text-sm text-fg hover:border-border focus:border-primary focus:outline-none"
              />
              {row.note ? <p className="px-1.5 text-xs text-fg-muted">{row.note}</p> : null}
              <div className="flex flex-wrap items-center gap-2 px-1.5">
                <label className="inline-flex items-center gap-1 text-xs text-fg-muted">
                  <input
                    type="number"
                    min={5}
                    max={480}
                    step={5}
                    value={row.minutes}
                    onChange={(event) => patch(row.key, { minutes: Math.max(5, Math.min(480, Number(event.target.value) || 5)) })}
                    aria-label="Dakika"
                    className="h-7 w-16 rounded-md border border-border bg-surface px-1.5 font-mono text-xs tabular-nums"
                  />
                  dk
                </label>
                {pages.length > 0 ? (
                  <select
                    value={row.pageId ?? ''}
                    onChange={(event) => patch(row.key, { pageId: event.target.value || null })}
                    aria-label="Sayfa"
                    className="h-7 max-w-[14rem] rounded-md border border-border bg-surface px-1.5 text-xs text-fg"
                  >
                    <option value="">Sayfa yok</option>
                    {pages.map((page) => (
                      <option key={page.id} value={page.id}>
                        {page.title}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <span className="font-mono text-xs text-fg-muted tabular-nums">
          {kept.length} görev · {formatMinutes(minutes)}
        </span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={Inbox} onClick={add} disabled={kept.length === 0}>
            Havuza ekle
          </Button>
        </div>
      </div>
    </div>
  );
}
