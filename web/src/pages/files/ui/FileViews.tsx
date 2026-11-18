import type { IsoDate } from '@contracts/enums.contract';
import { CategoryBadge, describeFile, FileGlyph, type LibraryFile, ReadingBadge } from '@entities/attachment';
import { FileMenu, type LibraryActions } from '@features/file-library';
import { filePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Spinner } from '@shared/ui';
import { ListChecks, Star } from 'lucide-react';
import { Link } from 'react-router';
import { addedLabel, placeOf } from '../model/format';

export interface FileViewProps {
  files: readonly LibraryFile[];
  today: IsoDate;
  actions: LibraryActions;
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  snippetOf: (file: LibraryFile) => string | null;
  thumbnailOf: (file: LibraryFile) => string | null;
}

function Busy({ file, actions }: { file: LibraryFile; actions: LibraryActions }) {
  if (actions.busyId === file.id) return <Spinner className="size-4 text-primary" />;
  if (actions.scanning.has(file.id)) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-primary">
        <Spinner className="size-3.5" /> taranıyor
      </span>
    );
  }
  return null;
}

/** The library as a list: name, place, type, when — sortable from the toolbar. */
export function FileList({ files, today, actions, selected, onToggle, snippetOf, thumbnailOf }: FileViewProps) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-soft">
      <div className="hidden grid-cols-[2rem_minmax(0,1fr)_14rem_8rem_6.5rem_2.25rem] items-center gap-3 border-b border-border bg-surface-muted/60 px-3 py-2 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase lg:grid">
        <span />
        <span>Ad</span>
        <span>Yer</span>
        <span>Tür</span>
        <span>Eklenme</span>
        <span />
      </div>
      <ul className="divide-y divide-border">
        {files.map((file) => {
          const isSelected = selected.has(file.id);
          const snippet = snippetOf(file);
          return (
            <li
              key={file.id}
              className={cn(
                'group grid grid-cols-[2rem_minmax(0,1fr)_2.25rem] items-center gap-3 px-3 py-2.5 lg:grid-cols-[2rem_minmax(0,1fr)_14rem_8rem_6.5rem_2.25rem]',
                isSelected ? 'bg-primary-muted/50' : 'hover:bg-surface-hover/60',
              )}
            >
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => onToggle(file.id)}
                aria-label={`${file.title} seç`}
                className={cn('size-4 justify-self-center accent-primary', !isSelected && 'opacity-60 group-hover:opacity-100 focus-visible:opacity-100')}
              />
              <Link to={filePath(file.id)} className="flex min-w-0 items-center gap-3 text-left">
                <FileGlyph file={file} previewUri={thumbnailOf(file)} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    {file.starredAt ? <Star className="size-3.5 shrink-0 fill-warning text-warning" aria-label="Yıldızlı" /> : null}
                    <span className="truncate text-sm font-medium text-fg">{file.title}</span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1">
                    <CategoryBadge category={file.category} />
                    <ReadingBadge file={file} />
                    <span className="truncate text-xs text-fg-muted lg:hidden">
                      {placeOf(file)} · {describeFile(file)} · {addedLabel(file.createdAt, today)}
                    </span>
                    <Busy file={file} actions={actions} />
                  </span>
                  {snippet ? <span className="mt-1 line-clamp-2 block text-xs text-fg-subtle">“…{snippet}…”</span> : null}
                </span>
              </Link>
              <span className="hidden min-w-0 text-[13px] text-fg-muted lg:block">
                <span className="block truncate">{placeOf(file)}</span>
                {file.taskTitle ? (
                  <span className="flex items-center gap-1 truncate text-xs text-fg-subtle">
                    <ListChecks className="size-3 shrink-0" aria-hidden />
                    <span className="truncate">{file.taskTitle}</span>
                  </span>
                ) : null}
              </span>
              <span className="hidden text-[13px] text-fg-muted lg:block">
                {describeFile(file)}
                {file.pageCount ? <span className="block text-xs text-fg-subtle">{file.pageCount} sayfa</span> : null}
              </span>
              <span className="hidden text-[13px] text-fg-muted tabular-nums lg:block">{addedLabel(file.createdAt, today)}</span>
              <FileMenu file={file} actions={actions} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The library as tiles: the picture or the type's icon first. */
export function FileGrid({ files, today, actions, selected, onToggle, snippetOf, thumbnailOf }: FileViewProps) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {files.map((file) => {
        const isSelected = selected.has(file.id);
        const snippet = snippetOf(file);
        return (
          <li
            key={file.id}
            className={cn(
              'group relative flex flex-col overflow-hidden rounded-xl border bg-surface shadow-soft transition-colors',
              isSelected ? 'border-primary ring-2 ring-primary/30' : 'border-border hover:border-border-strong',
            )}
          >
            <Link to={filePath(file.id)} className="flex flex-1 flex-col text-left">
              <span className="flex h-28 items-center justify-center overflow-hidden bg-surface-muted">
                <FileGlyph file={file} previewUri={thumbnailOf(file)} size="lg" className={thumbnailOf(file) ? 'rounded-none border-0' : 'bg-transparent'} />
              </span>
              <span className="flex flex-1 flex-col gap-1 p-3">
                <span className="line-clamp-2 text-sm font-medium text-fg">
                  {file.starredAt ? <Star className="mr-1 inline size-3.5 fill-warning align-[-2px] text-warning" aria-label="Yıldızlı" /> : null}
                  {file.title}
                </span>
                <span className="truncate text-xs text-fg-muted">{placeOf(file)}</span>
                <span className="truncate text-xs text-fg-subtle">
                  {describeFile(file)} · {addedLabel(file.createdAt, today)}
                </span>
                {snippet ? <span className="line-clamp-2 text-xs text-fg-subtle">“…{snippet}…”</span> : null}
                <span className="mt-auto flex flex-wrap gap-1 pt-1">
                  <CategoryBadge category={file.category} />
                  <ReadingBadge file={file} />
                  <Busy file={file} actions={actions} />
                </span>
              </span>
            </Link>
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => onToggle(file.id)}
              aria-label={`${file.title} seç`}
              className={cn('absolute top-2 left-2 size-4 accent-primary', !isSelected && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
            />
            <div className="absolute top-1.5 right-1.5 rounded-lg bg-surface/90 shadow-soft">
              <FileMenu file={file} actions={actions} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
