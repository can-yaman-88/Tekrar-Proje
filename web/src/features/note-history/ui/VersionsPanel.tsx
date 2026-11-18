import {
  diffCounts,
  diffLines,
  DiffView,
  type Note,
  NOTE_SNAPSHOT_REASON_LABEL,
  type NoteSnapshot,
  useNoteSnapshots,
} from '@entities/note';
import { describeError } from '@shared/lib/errors';
import { Button, Card, CardHeader, Dialog, SegmentedControl, Skeleton } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { History, RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { timeAgo } from '../model/timeAgo';

export interface VersionsPanelProps {
  note: Note;
  /** The note as it reads now — the editor's text while writing. */
  current: { title: string; body: string };
  /** Brings a version back; the page saves what is being written first and takes the restored text into the editor. */
  onRestore: (snapshot: NoteSnapshot) => Promise<void>;
}

const SHOWN = 5;

type Tab = 'changes' | 'version';

/** One version: what changed since, and the version as it read; "Geri yükle" brings it back. */
function VersionDialog({ snapshot, current, onClose, onRestore }: { snapshot: NoteSnapshot; current: VersionsPanelProps['current']; onClose: () => void; onRestore: VersionsPanelProps['onRestore'] }) {
  const [tab, setTab] = useState<Tab>('changes');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const renamed = snapshot.title !== current.title;
  const restore = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await onRestore(snapshot);
      onClose();
    } catch (error) {
      setProblem(describeError(error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`Sürüm · ${new Date(snapshot.createdAt).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' })}`}
      description={`Bundan sonra: ${NOTE_SNAPSHOT_REASON_LABEL[snapshot.reason].toLocaleLowerCase('tr')}. Geri yüklersen notun şimdiki hali de bir sürüm olarak kalır.`}
      footer={
        <>
          {problem ? <span className="mr-auto text-sm text-danger">{problem}</span> : null}
          <Button variant="ghost" onClick={onClose}>
            Kapat
          </Button>
          <Button icon={RotateCcw} onClick={() => void restore()} loading={busy}>
            Bu sürümü geri yükle
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <SegmentedControl<Tab>
          label="Görünüm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'changes', label: 'Şimdiye göre değişiklikler' },
            { value: 'version', label: 'Bu sürüm' },
          ]}
        />
        {renamed ? (
          <p className="text-sm text-fg-muted">
            Adı o zaman <strong className="text-fg">{snapshot.title}</strong> idi; şimdi <strong className="text-fg">{current.title}</strong>.
          </p>
        ) : null}
        {tab === 'changes' ? (
          <DiffView before={snapshot.body} after={current.body} className="max-h-[55dvh] overflow-y-auto" />
        ) : (
          <div className="max-h-[55dvh] overflow-y-auto rounded-lg border border-border px-5 py-4">
            {snapshot.body.trim() ? <Markdown note>{snapshot.body}</Markdown> : <p className="text-sm text-fg-subtle italic">Boş</p>}
          </div>
        )}
      </div>
    </Dialog>
  );
}

/**
 * "Sürümler": how the note read before — kept by the database, one every ten
 * minutes of writing and whenever something changed it for the student.
 */
export function VersionsPanel({ note, current, onRestore }: VersionsPanelProps) {
  const query = useNoteSnapshots(note.id);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<NoteSnapshot | null>(null);
  const snapshots = useMemo(() => query.data ?? [], [query.data]);
  // Each version against the one after it (the newest against the note now): what that change did.
  const counts = useMemo(
    () =>
      snapshots.map((snapshot, index) => {
        const after = index === 0 ? current.body : (snapshots[index - 1]?.body ?? current.body);
        return diffCounts(diffLines(snapshot.body, after));
      }),
    // Counting against the editor's text on every keystroke is wasted work: the newest is enough to follow it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshots, snapshots.length > 0 ? current.body : ''],
  );
  const shown = all ? snapshots : snapshots.slice(0, SHOWN);
  // Times read against when the list came: it is read again after every change of the note.
  const now = query.dataUpdatedAt;

  return (
    <Card>
      <CardHeader icon={History} title="Sürümler" description="Yazarken en çok 10 dakikada bir; asistan ya da bir yeniden adlandırma değiştirdiğinde her zaman." />
      <div className="px-2 pb-3">
        {query.isPending ? (
          <div className="space-y-2 px-2">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : snapshots.length === 0 ? (
          <p className="px-3 pb-1 text-[13px] text-fg-subtle">Henüz eski sürüm yok. Not değiştikçe burada birikir.</p>
        ) : (
          <ul className="space-y-0.5">
            {shown.map((snapshot, index) => {
              const count = counts[index] ?? { added: 0, removed: 0 };
              return (
                <li key={snapshot.id}>
                  <button
                    type="button"
                    onClick={() => setOpen(snapshot)}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[13px] hover:bg-surface-hover"
                    title={new Date(snapshot.createdAt).toLocaleString('tr-TR')}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-fg">{timeAgo(snapshot.createdAt, now)}</span>
                      <span className="block truncate text-xs text-fg-subtle">{NOTE_SNAPSHOT_REASON_LABEL[snapshot.reason]}</span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums">
                      {count.added > 0 ? <span className="text-success">+{count.added}</span> : null}
                      {count.added > 0 && count.removed > 0 ? ' ' : null}
                      {count.removed > 0 ? <span className="text-danger">−{count.removed}</span> : null}
                      {count.added === 0 && count.removed === 0 ? <span className="text-fg-subtle">ad</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {snapshots.length > SHOWN ? (
          <Button size="sm" variant="ghost" className="mt-1 ml-1" onClick={() => setAll((value) => !value)}>
            {all ? 'Daha az göster' : `Tümünü göster (${snapshots.length})`}
          </Button>
        ) : null}
      </div>
      {open ? <VersionDialog snapshot={open} current={current} onClose={() => setOpen(null)} onRestore={onRestore} /> : null}
    </Card>
  );
}
