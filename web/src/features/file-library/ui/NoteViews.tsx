import type { IsoDate } from '@contracts/enums.contract';
import { type Note, NoteGlyph, NoteKindBadge, NoteOriginBadge, noteDisplayTitle, notePreview, NoteTypeBadge, placeOfNote, TagChip } from '@entities/note';
import { outsideButtonLabel, useOutsideConnections } from '@entities/outside-ai';
import { useHiddenModules, useModuleOpen } from '@entities/profile';
import { assistantThreadPath, notePath, paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { IconButton, Menu, MenuItem, MenuLabel, MenuSeparator } from '@shared/ui';
import { MathText } from '@shared/ui/markdown';
import {
  Archive,
  ArchiveRestore,
  ArrowDownLeft,
  BookOpenCheck,
  ClipboardCopy,
  Download,
  FolderInput,
  Layers,
  ListChecks,
  MessageCircleQuestion,
  MessagesSquare,
  MoreHorizontal,
  PencilLine,
  Plug,
  SearchCheck,
  Star,
  StarOff,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { changedLabel } from '../model/format';
import type { NoteActions } from '../model/useNoteActions';

/** The study shortcuts for notes: the note goes to the assistant with a question in the box. */
function NoteAskItems({ notes, actions }: { notes: Note[]; actions: NoteActions }) {
  const cardsOpen = useModuleOpen('cards');
  return (
    <>
      <MenuLabel>Asistanla çalış</MenuLabel>
      <MenuItem icon={SearchCheck} onSelect={() => actions.ask('check', notes)}>
        Kontrol ettir
      </MenuItem>
      <MenuItem icon={BookOpenCheck} onSelect={() => actions.ask('summary', notes)}>
        Özetlet
      </MenuItem>
      <MenuItem icon={ListChecks} onSelect={() => actions.ask('quiz', notes)}>
        Mini sınav hazırlat
      </MenuItem>
      {cardsOpen ? (
        <MenuItem icon={Layers} onSelect={() => actions.ask('cards', notes)}>
          Kart çıkar
        </MenuItem>
      ) : null}
      <MenuItem icon={MessageCircleQuestion} onSelect={() => actions.ask('ask', notes)}>
        Soru sor
      </MenuItem>
      <OutsideNoteAskItems notes={notes} actions={actions} />
    </>
  );
}

/** The same shortcuts for an outside AI connected over MCP; without one, the way to connect it. */
function OutsideNoteAskItems({ notes, actions }: { notes: Note[]; actions: NoteActions }) {
  const connections = useOutsideConnections();
  const hidden = useHiddenModules();
  const label = outsideButtonLabel(connections.data);
  if (hidden.includes('outside_assistant')) return null;
  if (!connections.data?.length) {
    return (
      <>
        <MenuSeparator />
        <MenuItem icon={Plug} onSelect={() => actions.askOutside('ask', notes)}>
          Dış yapay zekâyla…
        </MenuItem>
      </>
    );
  }
  return (
    <>
      <MenuSeparator />
      <MenuLabel>🔌 {label} (MCP)</MenuLabel>
      <MenuItem icon={SearchCheck} onSelect={() => actions.askOutside('check', notes)}>
        Kontrol ettir
      </MenuItem>
      <MenuItem icon={BookOpenCheck} onSelect={() => actions.askOutside('summary', notes)}>
        Özetlet
      </MenuItem>
      <MenuItem icon={ListChecks} onSelect={() => actions.askOutside('quiz', notes)}>
        Mini sınav hazırlat
      </MenuItem>
      {hidden.includes('cards') ? null : (
        <MenuItem icon={Layers} onSelect={() => actions.askOutside('cards', notes)}>
          Kart çıkar
        </MenuItem>
      )}
      <MenuItem icon={MessageCircleQuestion} onSelect={() => actions.askOutside('ask', notes)}>
        Soru sor
      </MenuItem>
    </>
  );
}

/** "⋯" on a note: everything that can be done with it. */
export function NoteMenu({ note, actions, onPage = false }: { note: Note; actions: NoteActions; onPage?: boolean }) {
  const navigate = useNavigate();
  return (
    <Menu
      label={`${note.title} için seçenekler`}
      trigger={(props) => (
        <IconButton
          {...props}
          icon={MoreHorizontal}
          size="sm"
          label={`${note.title} için seçenekler`}
          className={onPage ? undefined : 'opacity-70 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100'}
        />
      )}
    >
      {onPage ? null : (
        <MenuItem icon={StickyNote} onSelect={() => actions.open(note)}>
          Notu aç
        </MenuItem>
      )}
      {note.sourceThreadId ? (
        <MenuItem icon={MessagesSquare} onSelect={() => void navigate(assistantThreadPath(note.sourceThreadId ?? ''))}>
          Geldiği sohbete git
        </MenuItem>
      ) : null}
      <MenuSeparator />
      <NoteAskItems notes={[note]} actions={actions} />
      <MenuSeparator />
      <MenuItem icon={note.starredAt ? StarOff : Star} onSelect={() => actions.star([note], note.starredAt === null)}>
        {note.starredAt ? 'Yıldızı kaldır' : 'Yıldızla'}
      </MenuItem>
      {note.kind === 'daily' ? null : (
        <>
          <MenuItem icon={FolderInput} onSelect={() => actions.openMove([note])}>
            Taşı…
          </MenuItem>
          <MenuItem icon={PencilLine} onSelect={() => actions.openRename(note)}>
            Yeniden adlandır
          </MenuItem>
        </>
      )}
      <MenuItem icon={note.archivedAt ? ArchiveRestore : Archive} onSelect={() => actions.archive([note], note.archivedAt === null)}>
        {note.archivedAt ? 'Arşivden çıkar' : 'Arşive kaldır'}
      </MenuItem>
      <MenuItem icon={ClipboardCopy} onSelect={() => actions.copy(note)}>
        Metni kopyala
      </MenuItem>
      <MenuItem icon={Download} onSelect={() => actions.download(note)}>
        Markdown olarak indir
      </MenuItem>
      <MenuItem icon={Trash2} tone="danger" onSelect={() => actions.remove([note], onPage ? () => navigate(paths.notes, { replace: true }) : undefined)}>
        Sil
      </MenuItem>
    </Menu>
  );
}

/**
 * Notes as rows: the note's icon, its name and first lines (or, when
 * searched, the line the word was found on), where it sits and when it last
 * changed. `compact` drops the place where it goes without saying (a topic's
 * or a task's own list).
 */
export function NoteList({
  notes,
  today,
  actions,
  snippetOf,
  compact = false,
  backlinks,
  placeLabel,
  className,
}: {
  notes: readonly Note[];
  today: IsoDate;
  actions: NoteActions;
  snippetOf?: (note: Note) => string | null;
  compact?: boolean;
  /** In a compact list, the part of the place that does not go without saying (a project's list: the page). */
  placeLabel?: (note: Note) => string | null;
  /** How many notes link to each one: shown beside it when given. */
  backlinks?: ReadonlyMap<string, number>;
  className?: string;
}) {
  return (
    <ul className={cn('divide-y divide-border', className)}>
      {notes.map((note) => {
        const snippet = snippetOf?.(note) ?? null;
        const preview = snippet ? `…${snippet}…` : notePreview(note.body, compact ? 110 : 180, note.title);
        return (
          <li key={note.id} className="group flex items-center gap-3 px-3 py-3 hover:bg-surface-hover/60">
            <Link to={notePath(note.id)} className="flex min-w-0 flex-1 items-start gap-3 text-left">
              <NoteGlyph size={compact ? 'sm' : 'md'} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  {note.starredAt ? <Star className="size-3.5 shrink-0 fill-warning text-warning" aria-label="Yıldızlı" /> : null}
                  <span className="truncate text-sm font-medium text-fg">{noteDisplayTitle(note)}</span>
                </span>
                {preview ? (
                  <span className={cn('mt-0.5 block text-xs text-fg-muted', compact ? 'line-clamp-1' : 'line-clamp-2')}>
                    <MathText>{preview}</MathText>
                  </span>
                ) : null}
                <span className="mt-1 flex flex-wrap items-center gap-1">
                  {compact ? null : note.kind === 'general' ? <NoteKindBadge /> : <NoteTypeBadge kind={note.kind} />}
                  {note.origin === 'own' && note.kind !== 'general' ? null : <NoteOriginBadge origin={note.origin} />}
                  {note.tags.slice(0, compact ? 2 : 4).map((tag) => (
                    <TagChip key={tag} tag={tag} />
                  ))}
                  {backlinks?.get(note.id) ? (
                    <span className="inline-flex items-center gap-0.5 text-xs text-fg-muted" title="Bu nota bağlanan not sayısı">
                      <ArrowDownLeft className="size-3" aria-hidden />
                      {backlinks.get(note.id)}
                    </span>
                  ) : null}
                  <span className="text-xs text-fg-muted">
                    {compact ? (placeLabel?.(note) ? `${placeLabel(note)} · ` : '') : `${placeOfNote(note)} · `}
                    {note.taskTitle && !compact ? `${note.taskTitle} · ` : ''}
                    {changedLabel(note.updatedAt, today)}
                  </span>
                </span>
              </span>
            </Link>
            <NoteMenu note={note} actions={actions} />
          </li>
        );
      })}
    </ul>
  );
}
