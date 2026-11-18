import type { IsoDate } from '@contracts/enums.contract';
import { MAS_ANCHOR_MAX } from '@contracts/mas.contract';
import type { MasProject } from '@entities/mas';
import { formatShortDate, useToday } from '@shared/lib/date';
import { Button, Dialog, TextArea, TextField } from '@shared/ui';
import { Snowflake } from 'lucide-react';
import { useState } from 'react';

/**
 * "❄️ Sınav haftası için dondur": until when (the day after the last exam
 * ahead is offered), and the first fifteen minutes for when it wakes. The
 * project's dated tasks go back to its pool: they leave the cockpit and stop
 * taking study time.
 */
export function FreezeDialog({
  project,
  open,
  onClose,
  suggestedUntil,
  examNote,
  openDated,
  onFreeze,
}: {
  project: MasProject;
  open: boolean;
  onClose: () => void;
  /** The day after the last exam of the coming weeks, if any. */
  suggestedUntil: IsoDate | null;
  /** "FIZ102 — Vize 1 (18 Kas)…" */
  examNote: string | null;
  /** Open tasks with a day: they go to the pool. */
  openDated: number;
  onFreeze: (until: IsoDate | null, next: string | null) => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Projeyi dondur" size="sm">
      {open ? (
        <FreezeForm
          key={project.id}
          project={project}
          onClose={onClose}
          suggestedUntil={suggestedUntil}
          examNote={examNote}
          openDated={openDated}
          onFreeze={onFreeze}
        />
      ) : null}
    </Dialog>
  );
}

function FreezeForm({
  project,
  onClose,
  suggestedUntil,
  examNote,
  openDated,
  onFreeze,
}: Omit<Parameters<typeof FreezeDialog>[0], 'open'>) {
  const today = useToday();
  const [until, setUntil] = useState<string>(suggestedUntil ?? '');
  const [next, setNext] = useState(project.anchorNext ?? '');
  const bad = until !== '' && until < today;
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (bad) return;
        onFreeze(until || null, next.trim() || null);
        onClose();
      }}
    >
      <p className="text-sm text-fg-muted">
        <span className="font-medium text-fg">{project.title}</span> uyku moduna geçer.{' '}
        {openDated > 0
          ? `Günü belli ${openDated} açık görevi havuza alınır: kokpitte görünmez, ders bütçenden düşmez.`
          : 'Günü belli açık görevi yok.'}{' '}
        Bu ayın hedefi varsa uyuduğu haftalar pay almaz.
      </p>
      <TextField
        label="Ne zamana kadar? (isteğe bağlı)"
        type="date"
        value={until}
        min={today}
        onChange={(event) => setUntil(event.target.value)}
        error={bad ? 'Geçmiş bir gün olamaz.' : null}
        {...(suggestedUntil ? { hint: `Öneri: ${formatShortDate(suggestedUntil)} — son sınavın ertesi günü${examNote ? ` (${examNote})` : ''}.` } : {})}
      />
      <TextArea
        label="Sıradaki ilk 15 dakika"
        value={next}
        onChange={(event) => setNext(event.target.value)}
        maxLength={MAS_ANCHOR_MAX}
        rows={2}
        placeholder="Döndüğünde ilk ne yapacaksın?"
        hint="Proje uyanınca ilk bunu görürsün."
        data-autofocus
      />
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="ghost" onClick={onClose}>
          Vazgeç
        </Button>
        <Button type="submit" icon={Snowflake}>
          Dondur
        </Button>
      </div>
    </form>
  );
}
