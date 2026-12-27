import type { IsoDate } from '@contracts/enums.contract';
import { NOTE_KIND_ICON, NOTE_LAYOUT_LABEL, type NoteKind, type NoteLayout, TagChip } from '@entities/note';
import { NewNoteDialog, NoteList, NoteMoveDialog, RenameNoteDialog } from '@features/file-library';
import { useLibraryPlaces } from '@entities/attachment';
import { useHiddenModules } from '@entities/profile';
import { isHiddenPath, notePath, paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatDayShort } from '@shared/lib/date';
import { Button, Callout, Card, EmptyState, ErrorState, Menu, MenuItem, Page, SegmentedControl, Skeleton, TextField } from '@shared/ui';
import {
  Archive,
  ArrowDownWideNarrow,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  Columns3,
  FolderKanban,
  GraduationCap,
  Hash,
  Layers,
  LayoutGrid,
  List,
  type LucideIcon,
  NotebookText,
  Plus,
  Search,
  Star,
  Table2,
  Unlink,
  Waypoints,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { HUB_SORT_LABEL, type HubSort, type HubView } from '../model/hub';
import { type BoardGroup, type NotesHubModel, useNotesHub } from '../model/useNotesHub';
import { FilterBar } from './FilterBar';
import { BoardLayout } from './layouts/BoardLayout';
import { CalendarLayout } from './layouts/CalendarLayout';
import { GalleryLayout } from './layouts/GalleryLayout';
import { TableLayout } from './layouts/TableLayout';
import { SavedViews } from './SavedViews';

const KIND_PLURAL: Record<Exclude<NoteKind, 'daily'>, string> = {
  lecture: 'Ders notları',
  concept: 'Kavram notları',
  feynman: 'Feynman kağıtları',
  general: 'Genel notlar',
  canvas: 'Beyaz tahtalar',
};

function FacetButton({ icon: Icon, label, count, active, onClick }: { icon?: LucideIcon; label: ReactNode; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors lg:w-full',
        active ? 'bg-primary-muted font-medium text-primary' : 'text-fg-muted hover:bg-surface-hover hover:text-fg',
      )}
    >
      {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-xs text-fg-subtle tabular-nums">{count}</span>
    </button>
  );
}

function FacetGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1 hidden px-2.5 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase lg:block">{title}</p>
      <div className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">{children}</div>
    </div>
  );
}

/** Views, kinds, courses and tags: a column beside the list, a scrolling row on a phone. */
function Facets({ vm }: { vm: NotesHubModel }) {
  const { facets, filter } = vm;
  const views: { value: HubView; label: string; icon: LucideIcon; count: number }[] = [
    { value: 'all', label: 'Tüm notlar', icon: NotebookText, count: facets.all },
    { value: 'starred', label: 'Yıldızlılar', icon: Star, count: facets.starred },
    { value: 'daily', label: 'Günlük notlar', icon: CalendarDays, count: facets.daily },
    { value: 'orphans', label: 'Bağlantısız notlar', icon: Unlink, count: facets.orphans },
  ];
  return (
    <nav aria-label="Not görünümleri" className="space-y-4">
      <SavedViews vm={vm} />
      <FacetGroup title="Görünüm">
        {views.map((view) => (
          <FacetButton key={view.value} icon={view.icon} label={view.label} count={view.count} active={filter.view === view.value} onClick={() => vm.setView(view.value)} />
        ))}
      </FacetGroup>
      <FacetGroup title="Tür">
        {(Object.keys(KIND_PLURAL) as Exclude<NoteKind, 'daily'>[]).map((kind) => (
          <FacetButton
            key={kind}
            icon={NOTE_KIND_ICON[kind]}
            label={KIND_PLURAL[kind]}
            count={facets.kinds.get(kind) ?? 0}
            active={filter.view === `kind:${kind}`}
            onClick={() => vm.setView(filter.view === `kind:${kind}` ? 'all' : `kind:${kind}`)}
          />
        ))}
      </FacetGroup>
      {facets.courses.length > 0 ? (
        <FacetGroup title="Ders">
          {facets.courses.map((course) => (
            <FacetButton key={course.value} icon={GraduationCap} label={course.label} count={course.count} active={filter.course === course.value} onClick={() => vm.setCourse(course.value)} />
          ))}
        </FacetGroup>
      ) : null}
      {facets.projects.length > 0 ? (
        <FacetGroup title="Proje">
          {facets.projects.map((project) => (
            <FacetButton key={project.value} icon={FolderKanban} label={project.label} count={project.count} active={filter.course === project.value} onClick={() => vm.setCourse(project.value)} />
          ))}
        </FacetGroup>
      ) : null}
      {facets.tags.length > 0 ? (
        <div>
          <p className="mb-1.5 hidden px-2.5 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase lg:block">Etiketler</p>
          <div className="flex flex-wrap gap-1 px-0.5 lg:px-2">
            {facets.tags.slice(0, 40).map((tag) => (
              <TagChip key={tag.value} tag={`${tag.label} ${tag.count}`} active={filter.tag?.toLocaleLowerCase('tr') === tag.value.toLocaleLowerCase('tr')} onClick={() => vm.setTag(tag.value)} />
            ))}
          </div>
        </div>
      ) : null}
      <FacetGroup title="Arşiv">
        <FacetButton icon={Archive} label="Arşiv" count={facets.archive} active={filter.view === 'archive'} onClick={() => vm.setView(filter.view === 'archive' ? 'all' : 'archive')} />
      </FacetGroup>
    </nav>
  );
}

/** The last seven study days plus future daily notes and a date picker for any day. */
function DailyStrip({ vm }: { vm: NotesHubModel }) {
  // On a narrow screen the strip scrolls; it opens on today, at its end.
  const toEnd = (list: HTMLOListElement | null) => {
    if (list) list.scrollLeft = list.scrollWidth;
  };
  const cells = [...vm.strip, ...vm.futureStrip];
  return (
    <Card className="mb-6 flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="mr-1 flex items-center gap-2">
        <CalendarDays className="size-4 text-success" aria-hidden />
        <span className="text-sm font-medium text-fg">Günlük notlar</span>
      </div>
      <ol ref={toEnd} className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto">
        {cells.map((cell) => {
          const isToday = cell.date === vm.studyDay;
          const isFuture = cell.date > vm.studyDay;
          const label = formatDayShort(cell.date);
          const look = cn(
            'flex min-w-14 flex-col items-center rounded-lg border px-2 py-1 text-xs transition-colors',
            cell.noteId
              ? isFuture
                ? 'border-primary/40 bg-primary-muted/60 text-fg hover:border-primary'
                : 'border-success/40 bg-success-muted text-fg hover:border-success'
              : 'border-dashed border-border text-fg-subtle hover:border-border-strong hover:text-fg',
            isToday && 'ring-2 ring-primary/40',
          );
          return (
            <li key={cell.date}>
              {cell.noteId ? (
                <Link to={notePath(cell.noteId)} className={look} title={`${label} notunu aç`}>
                  <span>{label}</span>
                  <span className={cn('text-[10px]', isFuture ? 'text-primary' : 'text-success')}>●</span>
                </Link>
              ) : (
                <button type="button" className={look} onClick={() => void vm.actions.openDaily(cell.date)} title={`${label} için not yaz`} disabled={vm.actions.openingDaily}>
                  <span>{label}</span>
                  <Plus className="size-3" aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <label className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
        <span className="sr-only">Günlük not tarihi seç</span>
        <input
          type="date"
          aria-label="Herhangi bir tarih için günlük not aç"
          defaultValue=""
          disabled={vm.actions.openingDaily}
          onChange={(event) => {
            const value = event.target.value;
            if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
              void vm.actions.openDaily(value as IsoDate);
              event.target.value = '';
            }
          }}
          className="h-8 rounded-lg border border-border bg-surface px-2 text-xs text-fg shadow-soft hover:border-border-strong"
          title="Herhangi bir geçmiş veya gelecek tarih için günlük not aç"
        />
      </label>
      <Button size="sm" variant="ghost" onClick={() => vm.setView('daily')}>
        Hepsi
      </Button>
    </Card>
  );
}

const LAYOUT_OPTIONS: { value: NoteLayout; label: string; icon: LucideIcon }[] = [
  { value: 'list', label: NOTE_LAYOUT_LABEL.list, icon: List },
  { value: 'table', label: NOTE_LAYOUT_LABEL.table, icon: Table2 },
  { value: 'board', label: NOTE_LAYOUT_LABEL.board, icon: Columns3 },
  { value: 'gallery', label: NOTE_LAYOUT_LABEL.gallery, icon: LayoutGrid },
  { value: 'calendar', label: NOTE_LAYOUT_LABEL.calendar, icon: CalendarRange },
];

const GROUP_LABEL: Record<BoardGroup, string> = { status: 'Duruma göre', kind: 'Türe göre', course: 'Derse / projeye göre' };

/** The notes laid out the way the view asks: a list, a table, a board, a gallery or a month. */
function Notes({ vm }: { vm: NotesHubModel }) {
  switch (vm.layout) {
    case 'table':
      return <TableLayout notes={vm.notes} backlinks={vm.backlinks} onUpdate={vm.update} />;
    case 'board':
      return <BoardLayout notes={vm.notes} group={vm.group} onUpdate={vm.update} />;
    case 'gallery':
      return <GalleryLayout notes={vm.notes} />;
    case 'calendar':
      return <CalendarLayout notes={vm.notes} month={vm.month} today={vm.today} onMonth={vm.setMonth} />;
    default:
      return <NoteList notes={vm.notes} today={vm.today} actions={vm.actions} snippetOf={vm.snippetOf} backlinks={vm.backlinks} />;
  }
}

function SortMenu({ vm }: { vm: NotesHubModel }) {
  return (
    <Menu
      label="Sırala"
      align="end"
      trigger={(props) => (
        <Button {...props} size="sm" variant="ghost" icon={ArrowDownWideNarrow}>
          {HUB_SORT_LABEL[vm.sort]}
        </Button>
      )}
    >
      {(Object.keys(HUB_SORT_LABEL) as HubSort[]).map((sort) => (
        <MenuItem key={sort} onSelect={() => vm.setSort(sort)}>
          {HUB_SORT_LABEL[sort]}
        </MenuItem>
      ))}
    </Menu>
  );
}

/**
 * Not merkezi: the student's notes as a knowledge base — templates, the
 * day's note, [[links]] between notes and to topics, tags, the archive.
 */
export function NotesPage() {
  const vm = useNotesHub();
  const places = useLibraryPlaces(vm.today);
  const hidden = useHiddenModules();

  return (
    <Page
      title="Notlar"
      description="Ders notların, kavramların, Feynman kağıtların ve günlük notların; birbirine [[bağlantılarla]] bağlı."
      width="wide"
      actions={
        <>
          {isHiddenPath(paths.notesGraph, hidden) ? null : (
            <Link to={paths.notesGraph}>
              <Button variant="ghost" icon={Waypoints}>
                Grafik
              </Button>
            </Link>
          )}
          {vm.todayNoteId ? (
            <Link to={notePath(vm.todayNoteId)}>
              <Button variant="secondary" icon={CalendarPlus}>
                Bugünün notu
              </Button>
            </Link>
          ) : (
            <Button variant="secondary" icon={CalendarPlus} loading={vm.actions.openingDaily} onClick={() => void vm.actions.openDaily()}>
              Bugünün notu
            </Button>
          )}
          <Button icon={Plus} onClick={() => vm.openNew()}>
            Yeni not
          </Button>
        </>
      }
    >
      {vm.centerMissing ? (
        <Callout tone="warning" title="Veritabanı güncellemesi gerekiyor" className="mb-6">
          Notların türü, etiketleri, günlük notlar ve bağlantılar için <code>supabase db push</code> çalıştırılmalı. O zamana kadar notlar eskisi gibi görünür.
        </Callout>
      ) : null}

      {vm.isLoading ? (
        <div className="space-y-3" aria-busy>
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-96 w-full" />
        </div>
      ) : vm.error ? (
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      ) : vm.total === 0 ? (
        <EmptyState
          icon={NotebookText}
          title="Henüz notun yok"
          message="Bir şablonla başla ya da bugünün notunu aç. [[ yazarak notlarını birbirine, konularına ve görevlerine bağlayabilirsin."
          action={{ label: 'Yeni not', onClick: () => vm.openNew() }}
        />
      ) : (
        <>
          <DailyStrip vm={vm} />
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start">
            <aside className="min-w-0 lg:sticky lg:top-4">
              <Facets vm={vm} />
            </aside>
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <TextField
                    label="Notlarda ara"
                    hideLabel
                    value={vm.query}
                    onChange={(event) => vm.setQuery(event.target.value)}
                    placeholder="Ara: başlık, metin, #etiket…"
                    trailing={<Search className="size-4 text-fg-subtle" aria-hidden />}
                  />
                </div>
                <SegmentedControl<NoteLayout> label="Düzen" value={vm.layout} onChange={vm.setLayout} options={LAYOUT_OPTIONS.map(({ value, label, icon }) => ({ value, label, icon }))} />
                {vm.layout === 'board' ? (
                  <Menu
                    label="Gruplama"
                    align="end"
                    trigger={(props) => (
                      <Button {...props} size="sm" variant="ghost" icon={Columns3}>
                        {GROUP_LABEL[vm.group]}
                      </Button>
                    )}
                  >
                    {(Object.keys(GROUP_LABEL) as BoardGroup[]).map((group) => (
                      <MenuItem key={group} onSelect={() => vm.setGroup(group)}>
                        {GROUP_LABEL[group]}
                      </MenuItem>
                    ))}
                  </Menu>
                ) : null}
                {vm.layout === 'list' || vm.layout === 'gallery' ? <SortMenu vm={vm} /> : null}
              </div>
              <FilterBar conditions={vm.conditions} courses={[...vm.facets.courses, ...vm.facets.projects].map(({ value, label }) => ({ value, label }))} onChange={vm.setConditions} />
              {vm.filtered ? (
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-fg-muted">
                  <span>{vm.notes.length} not</span>
                  {vm.filter.tag ? (
                    <span className="inline-flex items-center gap-1">
                      <Hash className="size-3" aria-hidden />
                      {vm.filter.tag}
                    </span>
                  ) : null}
                  <Button size="sm" variant="ghost" icon={X} onClick={vm.clear}>
                    Süzgeci kaldır
                  </Button>
                </div>
              ) : null}
              <Card className="overflow-hidden">
                {vm.notes.length === 0 && vm.layout !== 'calendar' ? (
                  <EmptyState icon={Layers} title="Bu görünümde not yok" message="Başka bir görünüm seç ya da aramayı değiştir." action={{ label: 'Süzgeci kaldır', onClick: vm.clear }} />
                ) : (
                  <Notes vm={vm} />
                )}
              </Card>
            </div>
          </div>
        </>
      )}

      <NewNoteDialog request={vm.newNote} actions={vm.actions} onClose={vm.closeNew} />
      <NoteMoveDialog actions={vm.actions} places={places.data} />
      <RenameNoteDialog actions={vm.actions} />
    </Page>
  );
}
