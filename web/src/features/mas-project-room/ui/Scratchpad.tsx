import { MAS_SCRATCH_TEXT_MAX, MAS_SCRATCHPAD_MAX, type MasScratchTask } from '@contracts/mas.contract';
import { masRepository, useMasScratchpad, useMasScratchTasks, type MasProjectPage } from '@entities/mas';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, SegmentedControl, Skeleton } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { NotebookPen, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useAutosave } from '../model/useAutosave';
import { SaveBadge } from './SaveBadge';
import { ScratchTasksDialog } from './ScratchTasksDialog';

type Mode = 'write' | 'read';
const MODES = [
  { value: 'write' as const, label: 'Yaz' },
  { value: 'read' as const, label: 'Önizle' },
];

/**
 * Karalama defteri: the project's free notes — decisions, wild ideas, server
 * commands, bug notes — saved as typed (markdown, monospace). "✨ Notlardan
 * görev çıkar" reads them for tasks and shows a preview; the ticked ones go
 * to the project's pool.
 */
export function Scratchpad({ projectId, pages }: { projectId: string; pages: readonly MasProjectPage[] }) {
  const today = useToday();
  const stored = useMasScratchpad(projectId);
  const draw = useMasScratchTasks();
  const pad = useAutosave(stored.data ?? null, (text) => masRepository.saveScratchpad(projectId, text));
  const [mode, setMode] = useState<Mode>('write');
  const [found, setFound] = useState<{ tasks: MasScratchTask[]; source: 'model' | 'deterministic' } | null>(null);

  const drawTasks = () => {
    pad.flush();
    const text = pad.text.trim().slice(0, MAS_SCRATCH_TEXT_MAX);
    if (!text) {
      showToast('Önce deftere birkaç not yaz.', 'info');
      return;
    }
    draw.mutate(
      { today, projectId, text },
      {
        onSuccess: (result) => {
          if (result.tasks.length === 0) showToast('Notlarda havuza eklenecek yeni bir iş bulunamadı.', 'info');
          else setFound(result);
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  return (
    <section aria-labelledby="scratchpad-title" className="neon-panel space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <NotebookPen className="size-[18px] text-primary" aria-hidden />
        <h2 id="scratchpad-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Karalama defteri
        </h2>
        <SaveBadge state={pad.state} />
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <SegmentedControl label="Defter görünümü" options={MODES} value={mode} onChange={setMode} />
          <Button size="sm" icon={Sparkles} onClick={drawTasks} loading={draw.isPending}>
            Notlardan görev çıkar
          </Button>
        </span>
      </div>
      {stored.isPending ? (
        <Skeleton className="h-48 w-full rounded-xl" />
      ) : mode === 'write' ? (
        <textarea
          value={pad.text}
          onChange={(event) => pad.change(event.target.value)}
          onBlur={pad.flush}
          maxLength={MAS_SCRATCHPAD_MAX}
          spellCheck={false}
          aria-label="Karalama defteri"
          placeholder={'Mimari kararlar, fikirler, komutlar, hata kayıtları…\n- [ ] yapılacak bir iş (45 dk)\nTODO: README güncelle'}
          className="min-h-56 w-full resize-y rounded-xl border border-border bg-background/70 px-3 py-2.5 font-mono text-[13px] leading-relaxed text-fg placeholder:text-fg-subtle focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none"
        />
      ) : pad.text.trim() ? (
        <div className="min-h-56 rounded-xl border border-border bg-background/40 px-4 py-3">
          <Markdown>{pad.text}</Markdown>
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-[13px] text-fg-subtle">Defter boş.</p>
      )}
      <p className="text-xs text-fg-subtle">
        Kendiliğinden kaydedilir. "Notlardan görev çıkar" yazdıklarını okur, havuza eklenecek işleri önerir; sen işaretlediklerini eklersin.
      </p>
      <ScratchTasksDialog projectId={projectId} pages={pages} found={found} onClose={() => setFound(null)} />
    </section>
  );
}
