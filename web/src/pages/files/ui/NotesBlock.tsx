import { NoteList, NoteMoveDialog, RenameNoteDialog } from '@features/file-library';
import { cn } from '@shared/lib/cn';
import { Button, EmptyState, Skeleton } from '@shared/ui';
import { ChevronRight, Plus, StickyNote } from 'lucide-react';
import type { FilesPageModel } from '../model/useFilesPage';

/**
 * The notes of the folder on screen, in a section of their own: notes are
 * not files, so they never mix into the file list — answers kept from the
 * assistant, the student's own notes, a quiz's notes gathered.
 */
export function NotesBlock({ vm }: { vm: FilesPageModel }) {
  const { notes } = vm;
  const shown = notes.limit === null ? notes.shown : notes.shown.slice(0, notes.limit);
  const searching = vm.query.trim().length > 0 || vm.filter.courseId !== 'all' || vm.filter.starred;
  if (!notes.open) return null;
  if (!notes.only) {
    // Beside the files a section only when it has notes; before the first note, the overview says where they come from.
    if (notes.all.length === 0) return vm.overview && !notes.loading ? <NotesHint onWrite={notes.writeNew} /> : null;
    if (notes.shown.length === 0) return null;
  }
  return (
    <section className="space-y-3" aria-label="Notlar">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
          <StickyNote className="size-3.5 text-warning" aria-hidden />
          {notes.only ? 'Notlar' : vm.overview ? 'Son notlar' : 'Bu klasördeki notlar'} <span className="font-normal tabular-nums">· {notes.shown.length}</span>
        </h2>
        <div className="flex items-center gap-2">
          {notes.limit !== null && notes.shown.length > notes.limit ? (
            <Button size="sm" variant="ghost" onClick={() => vm.goTo({ kind: 'notes' })}>
              Tüm notlar <ChevronRight className="size-4" aria-hidden />
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" icon={Plus} loading={notes.actions.creating} onClick={notes.writeNew}>
            Yeni not
          </Button>
        </div>
      </div>
      {notes.loading ? (
        <Skeleton className="h-16 w-full rounded-xl" />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={StickyNote}
          title={searching ? 'Eşleşen not yok' : 'Burada not yok'}
          message={
            searching
              ? 'Başka bir söz dene ya da filtreleri temizle.'
              : 'Asistanın bir cevabının altındaki “Not olarak kaydet” ile cevapları not olarak saklayabilir ya da “Yeni not” ile kendin yazabilirsin.'
          }
          action={searching ? { label: 'Filtreleri temizle', onClick: vm.clearFilters } : { label: 'Yeni not', onClick: notes.writeNew }}
          className="rounded-xl border border-dashed border-border-strong py-10"
        />
      ) : (
        <div className={cn('overflow-hidden rounded-xl border border-warning/25 bg-surface shadow-soft')}>
          <NoteList notes={shown} today={vm.today} actions={notes.actions} snippetOf={notes.snippetOf} />
        </div>
      )}
      <NoteMoveDialog actions={notes.actions} places={vm.places} />
      <RenameNoteDialog actions={notes.actions} />
    </section>
  );
}

/** The overview, before the first note: where notes come from, in one line. */
function NotesHint({ onWrite }: { onWrite: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-warning/40 bg-warning-muted/30 px-4 py-3">
      <StickyNote className="size-5 shrink-0 text-warning" aria-hidden />
      <p className="min-w-0 flex-1 text-xs text-fg-muted">
        <span className="font-semibold text-fg">Notlar</span> dosyalardan ayrı bir türdür: asistanın cevaplarını “Not olarak kaydet” ile buraya alabilir ya da
        kendi notunu yazabilirsin. Asistana # ile verirsin.
      </p>
      <Button size="sm" variant="secondary" icon={Plus} onClick={onWrite}>
        Yeni not
      </Button>
    </div>
  );
}
