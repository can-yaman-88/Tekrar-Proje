import { cleanProperties, confidenceOf, type Note, NOTE_KIND_LABEL, NOTE_STATUSES, noteDisplayTitle, placeOfNote, statusOf, TagChip } from '@entities/note';
import { notePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatShortDate, localDateOf } from '@shared/lib/date';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';

type Column = 'title' | 'kind' | 'place' | 'status' | 'confidence' | 'tags' | 'links' | 'updated';

const COLUMNS: { key: Column; label: string; className?: string }[] = [
  { key: 'title', label: 'Ad' },
  { key: 'kind', label: 'Tür', className: 'hidden md:table-cell' },
  { key: 'place', label: 'Yer', className: 'hidden lg:table-cell' },
  { key: 'status', label: 'Durum' },
  { key: 'confidence', label: 'Güven', className: 'hidden sm:table-cell' },
  { key: 'tags', label: 'Etiketler', className: 'hidden xl:table-cell' },
  { key: 'links', label: 'Bağ', className: 'hidden md:table-cell' },
  { key: 'updated', label: 'Değişti' },
];

/**
 * Notion's table: one row a note, its properties in columns. A header sorts;
 * status and confidence change right in the cell.
 */
export function TableLayout({
  notes,
  backlinks,
  onUpdate,
}: {
  notes: readonly Note[];
  backlinks: ReadonlyMap<string, number>;
  onUpdate: (ids: readonly string[], changes: { properties: Note['properties'] }) => void;
}) {
  const [sort, setSort] = useState<{ key: Column; down: boolean } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return notes;
    const value = (note: Note): string | number => {
      switch (sort.key) {
        case 'title':
          return noteDisplayTitle(note).toLocaleLowerCase('tr');
        case 'kind':
          return NOTE_KIND_LABEL[note.kind];
        case 'place':
          return placeOfNote(note);
        case 'status':
          return NOTE_STATUSES.findIndex((status) => status.value === statusOf(note));
        case 'confidence':
          return confidenceOf(note) ?? 0;
        case 'tags':
          return note.tags.join(' ');
        case 'links':
          return backlinks.get(note.id) ?? 0;
        case 'updated':
          return note.updatedAt;
      }
    };
    return [...notes].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'tr', { numeric: true });
      return sort.down ? -order : order;
    });
  }, [backlinks, notes, sort]);

  const setProperty = (note: Note, key: string, value: string | number | null) => {
    onUpdate([note.id], { properties: cleanProperties({ ...note.properties, [key]: value }) });
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-[13px]">
        <thead className="border-b border-border bg-surface-muted/50 text-xs text-fg-muted">
          <tr>
            {COLUMNS.map((column) => (
              <th key={column.key} scope="col" className={cn('px-3 py-2 font-medium', column.className)}>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 hover:text-fg"
                  onClick={() => setSort((was) => (was?.key === column.key ? (was.down ? null : { key: column.key, down: true }) : { key: column.key, down: false }))}
                >
                  {column.label}
                  {sort?.key === column.key ? sort.down ? <ArrowDown className="size-3" aria-hidden /> : <ArrowUp className="size-3" aria-hidden /> : null}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((note) => {
            const status = statusOf(note);
            const confidence = confidenceOf(note);
            return (
              <tr key={note.id} className="border-b border-border last:border-b-0 hover:bg-surface-hover/50">
                <td className="max-w-72 px-3 py-2">
                  <Link to={notePath(note.id)} className="block truncate font-medium text-fg hover:text-primary">
                    {noteDisplayTitle(note)}
                  </Link>
                </td>
                <td className="hidden px-3 py-2 text-fg-muted md:table-cell">{NOTE_KIND_LABEL[note.kind]}</td>
                <td className="hidden max-w-56 truncate px-3 py-2 text-fg-muted lg:table-cell">{placeOfNote(note)}</td>
                <td className="px-3 py-1.5">
                  {note.kind === 'daily' ? null : (
                    <select
                      aria-label={`${note.title} durumu`}
                      value={status ?? ''}
                      onChange={(event) => setProperty(note, 'status', event.target.value || null)}
                      className="h-7 rounded-md border border-transparent bg-transparent px-1 text-[13px] text-fg hover:border-border"
                    >
                      <option value="">—</option>
                      {NOTE_STATUSES.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
                <td className="hidden px-3 py-1.5 sm:table-cell">
                  {note.kind === 'daily' ? null : (
                    <span className="inline-flex" role="radiogroup" aria-label={`${note.title} güveni`}>
                      {[1, 2, 3, 4, 5].map((level) => (
                        <button
                          key={level}
                          type="button"
                          role="radio"
                          aria-checked={confidence === level}
                          aria-label={`${level}/5`}
                          onClick={() => setProperty(note, 'confidence', confidence === level ? null : level)}
                          className={cn('px-0.5 text-sm leading-none', confidence !== null && level <= confidence ? 'text-warning' : 'text-fg-subtle/50 hover:text-warning/70')}
                        >
                          ★
                        </button>
                      ))}
                    </span>
                  )}
                </td>
                <td className="hidden px-3 py-2 xl:table-cell">
                  <span className="flex flex-wrap gap-1">
                    {note.tags.slice(0, 4).map((tag) => (
                      <TagChip key={tag} tag={tag} />
                    ))}
                  </span>
                </td>
                <td className="hidden px-3 py-2 text-fg-muted tabular-nums md:table-cell">{backlinks.get(note.id) ?? 0}</td>
                <td className="px-3 py-2 whitespace-nowrap text-fg-muted">{formatShortDate(localDateOf(note.updatedAt))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
