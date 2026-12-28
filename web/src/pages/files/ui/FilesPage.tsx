import {
  ATTACHMENT_CATEGORIES,
  ATTACHMENT_QUOTA_LABEL,
  CATEGORY_ICON,
  CATEGORY_LABEL,
  FILE_TYPE_LABEL,
  FilePreviewDialog,
  formatBytes,
  LIBRARY_SORTS,
  type LibrarySort,
  readingOf,
  SORT_LABEL,
} from '@entities/attachment';
import {
  AskMenuButton,
  BulkBar,
  CategoryDialog,
  LinkDialog,
  MoveDialog,
  RenameFileDialog,
  UploadDialog,
} from '@features/file-library';
import { coursePath, examPath, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Button, buttonStyles, EmptyState, ErrorState, Page, ProgressBar, SegmentedControl, Skeleton, Spinner, ToggleChip } from '@shared/ui';
import {
  ArrowLeft,
  ChevronRight,
  FileUp,
  FolderOpen,
  LayoutGrid,
  Link2,
  List,
  ScanText,
  Search,
  SearchX,
  Star,
  StickyNote,
  Upload,
  X,
} from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';
import { Link } from 'react-router';
import { type FilesPageModel, type LibraryType, useFilesPage } from '../model/useFilesPage';
import { NotesBlock } from './NotesBlock';
import { FileGrid, FileList } from './FileViews';
import { CourseFolders, ExamFolders, ProjectFolders, ProjectPageFolders, RecentStrip, TopicFolders } from './Folders';

const ACCEPTED = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';
const SELECT =
  'h-9 rounded-lg border border-border bg-surface px-3 text-xs text-fg shadow-soft focus-visible:border-primary focus-visible:outline-none';
const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');

function StorageMeter({ used, quota }: { used: number | null; quota: number }) {
  if (used === null) return null;
  const share = used / quota;
  return (
    <div className="hidden w-44 sm:block" title={`Dosya alanın: her dosya 20 MB’a kadar, toplam ${ATTACHMENT_QUOTA_LABEL}`}>
      <div className="mb-1 flex items-baseline justify-between text-xs text-fg-muted">
        <span>Alan</span>
        <span className="tabular-nums">
          {formatBytes(used) || '0 KB'} / {ATTACHMENT_QUOTA_LABEL}
        </span>
      </div>
      <ProgressBar value={share} tone={share > 0.9 ? 'danger' : share > 0.75 ? 'warning' : 'primary'} label="Kullanılan dosya alanı" />
    </div>
  );
}

function Toolbar({ vm }: { vm: FilesPageModel }) {
  const typeOptions: { value: LibraryType; label: string }[] = [
    { value: 'all', label: 'Tümü' },
    ...(['pdf', 'image', 'link'] as const).map((type) => ({ value: type, label: FILE_TYPE_LABEL[type] })),
    // Notes are a kind of their own: picked here, the list shows notes and no files.
    ...(vm.notes.open ? [{ value: 'note' as const, label: 'Not' }] : []),
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-10 min-w-56 flex-1 items-center gap-2 rounded-xl border border-border bg-surface px-3 shadow-soft focus-within:border-primary">
          <Search className="size-4 shrink-0 text-fg-muted" aria-hidden />
          <span className="sr-only">Dosyalarda ara</span>
          <input
            type="search"
            value={vm.query}
            onChange={(event) => vm.setQuery(event.target.value)}
            placeholder="Ara: dosya adı, ders, konu ya da içinde geçen bir söz…"
            className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-muted [&::-webkit-search-cancel-button]:hidden"
          />
          {vm.searching ? <Spinner className="size-4 text-primary" /> : null}
          {vm.query ? (
            <button type="button" onClick={() => vm.setQuery('')} aria-label="Aramayı temizle" className="rounded p-0.5 text-fg-muted hover:text-fg">
              <X className="size-4" aria-hidden />
            </button>
          ) : null}
        </label>
        <select aria-label="Sırala" value={vm.sort} onChange={(event) => vm.setSort(event.target.value as LibrarySort)} className={SELECT}>
          {LIBRARY_SORTS.map((sort) => (
            <option key={sort} value={sort}>
              {SORT_LABEL[sort]}
            </option>
          ))}
        </select>
        <SegmentedControl<'list' | 'grid'>
          label="Görünüm"
          value={vm.view}
          onChange={vm.setView}
          options={[
            { value: 'list', label: 'Liste', icon: List },
            { value: 'grid', label: 'Kutular', icon: LayoutGrid },
          ]}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl<LibraryType> label="Dosya türü" value={vm.type} onChange={vm.setType} options={typeOptions} />
        <select aria-label="Ders" value={vm.filter.courseId} onChange={(event) => vm.setCourse(event.target.value)} className={SELECT}>
          <option value="all">Tüm dersler</option>
          {(vm.places?.courses ?? []).map((course) => (
            <option key={course.id} value={course.id}>
              {course.name}
            </option>
          ))}
          <option value="none">Genel (derssiz)</option>
        </select>
        <ToggleChip selected={vm.filter.starred} onClick={() => vm.setStarred(!vm.filter.starred)}>
          <Star className={cn('size-3.5', vm.filter.starred && 'fill-current')} aria-hidden />
          Yıldızlı
        </ToggleChip>
        {vm.filtered || vm.query ? (
          <Button size="sm" variant="ghost" icon={X} onClick={vm.clearFilters}>
            Filtreleri temizle
          </Button>
        ) : null}
      </div>

      <div className={cn('-mx-1 flex gap-2 overflow-x-auto px-1 pb-1', vm.notes.only && 'hidden')} role="group" aria-label="Kategori">
        <ToggleChip selected={vm.filter.category === 'all'} onClick={() => vm.setCategory('all')}>
          Tümü
        </ToggleChip>
        {ATTACHMENT_CATEGORIES.map((category) => {
          const Icon = CATEGORY_ICON[category];
          const count = vm.categoryCounts[category];
          if (count === 0 && vm.filter.category !== category) return null;
          return (
            <ToggleChip key={category} selected={vm.filter.category === category} count={count} onClick={() => vm.setCategory(vm.filter.category === category ? 'all' : category)}>
              <Icon className="size-3.5" aria-hidden />
              {CATEGORY_LABEL[category]}
            </ToggleChip>
          );
        })}
      </div>
    </div>
  );
}

/** "Dosyalar › Fizik II › Gauss Yasası", with the way back and the way to the course, topic or exam itself. */
function FolderHeader({ vm }: { vm: FilesPageModel }) {
  if (vm.folder.kind === 'root') return null;
  const parent = vm.crumbs.at(-2);
  const folder = vm.folder;
  const pageLink =
    folder.kind === 'course'
      ? { to: coursePath(folder.id), label: 'Ders sayfası' }
      : folder.kind === 'topic'
        ? { to: topicPath(folder.id), label: 'Konu sayfası' }
        : folder.kind === 'exam'
          ? { to: examPath(folder.id), label: 'Sınav modu' }
          : null;
  const readable = vm.shown.filter((file) => file.kind === 'file');
  return (
    <div className="flex flex-wrap items-center gap-2">
      {parent ? (
        <button
          type="button"
          onClick={() => vm.goTo(parent.folder)}
          aria-label={`${parent.label} klasörüne dön`}
          className="inline-flex size-8 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-hover hover:text-fg"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </button>
      ) : null}
      <nav aria-label="Klasör yolu" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm">
        {vm.crumbs.map((crumb, index) => {
          const last = index === vm.crumbs.length - 1;
          return (
            <span key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1">
              {index > 0 ? <ChevronRight className="size-3.5 shrink-0 text-fg-muted" aria-hidden /> : null}
              {last ? (
                <span className="truncate font-semibold text-fg" aria-current="page">
                  {crumb.label}
                </span>
              ) : (
                <button type="button" onClick={() => vm.goTo(crumb.folder)} className="truncate text-fg-muted hover:text-fg hover:underline">
                  {crumb.label}
                </button>
              )}
            </span>
          );
        })}
      </nav>
      {readable.length > 0 ? <AskMenuButton files={readable.slice(0, 4)} actions={vm.actions} /> : null}
      {pageLink ? (
        <Link to={pageLink.to} className={buttonStyles({ variant: 'ghost', size: 'sm' })}>
          {pageLink.label}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}

/**
 * Dosyalar: every PDF, photo and link of the student in one place — the
 * newest first, then a folder per course (and per topic inside it), the
 * exams ahead as folders of their own, and a list that searches inside the
 * files, filters by kind, type and course, and sorts by date, name or size.
 */
export function FilesPage() {
  const vm = useFilesPage();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragDepth, setDragDepth] = useState(0);
  const { actions } = vm;
  const dialog = actions.dialog;
  const preview = actions.preview;
  const previewReading = preview ? readingOf(preview.file) : null;

  const pageActions = (
    <>
      <StorageMeter used={vm.space.used} quota={vm.space.quota} />
      {vm.inProject || !vm.notes.open ? null : (
        <Button variant="secondary" icon={StickyNote} loading={vm.notes.actions.creating} onClick={vm.notes.writeNew}>
          Yeni not
        </Button>
      )}
      <Button variant="secondary" icon={Link2} onClick={actions.openLink}>
        Link ekle
      </Button>
      <Button icon={FileUp} onClick={() => inputRef.current?.click()} loading={actions.uploading > 0}>
        {actions.uploading > 0 ? `Yükleniyor (${actions.uploading})` : 'Yükle'}
      </Button>
    </>
  );

  if (vm.error) {
    return (
      <Page title="Dosyalar" width="wide">
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      </Page>
    );
  }

  const listTitle =
    vm.folder.kind === 'root'
      ? vm.overview
        ? 'Tüm dosyalar'
        : 'Sonuçlar'
      : vm.query || vm.filtered
        ? 'Bu klasörde bulunanlar'
        : 'Bu klasördeki dosyalar';
  const allSelected = vm.shown.length > 0 && vm.shown.every((file) => vm.selected.has(file.id));

  return (
    <Page
      title="Dosyalar"
      description="PDF’lerin, fotoğrafların, linklerin ve notların: derslere ve konulara göre klasörlerde, içinde geçen sözle aranabilir."
      width="wide"
      actions={pageActions}
    >
      <div
        className="relative space-y-6"
        onDragEnter={(event) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          setDragDepth((depth) => depth + 1);
        }}
        onDragOver={(event) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={(event) => {
          if (!hasFiles(event)) return;
          setDragDepth((depth) => Math.max(0, depth - 1));
        }}
        onDrop={(event) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          setDragDepth(0);
          actions.pickFiles(Array.from(event.dataTransfer.files));
        }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPTED}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            actions.pickFiles(Array.from(event.target.files ?? []));
            event.target.value = '';
          }}
        />

        <FolderHeader vm={vm} />
        <Toolbar vm={vm} />

        {vm.isLoading ? (
          <div className="space-y-3" aria-busy>
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : vm.notes.only ? (
          <NotesBlock vm={vm} />
        ) : vm.files.length === 0 && vm.notes.all.length === 0 && vm.folder.kind === 'root' ? (
          <EmptyState
            icon={FolderOpen}
            title="Dosya kütüphanen boş"
            message="Ders notlarını, çıkmış sınavları, ödevleri ve çözümleri buraya yükle; derslere ve konulara göre klasörlenir, içlerinde geçen sözle aranır ve asistana tek tıkla verilir. Görevlere eklediğin dosyalar da burada toplanır."
            action={{ label: 'Dosya yükle', onClick: () => inputRef.current?.click() }}
            secondaryAction={{ label: 'Link ekle', onClick: actions.openLink }}
          />
        ) : (
          <>
            {vm.overview ? (
              <>
                <RecentStrip files={vm.recent} today={vm.today} thumbnailOf={vm.thumbnailOf} />
                <ExamFolders exams={vm.examFolders} onOpen={vm.goTo} />
                <CourseFolders
                  courses={vm.courseFolders}
                  starredCount={vm.starredCount}
                  assistantCount={vm.assistantCount}
                  generalCount={vm.generalCount}
                  notesCount={vm.notes.all.length}
                  onOpen={vm.goTo}
                />
                <ProjectFolders projects={vm.projectFolders} onOpen={vm.goTo} />
              </>
            ) : !vm.query && !vm.filtered ? (
              vm.folder.kind === 'project' ? (
                <ProjectPageFolders projectId={vm.folder.id} pages={vm.projectPageFolders} onOpen={vm.goTo} />
              ) : (
                <TopicFolders topics={vm.topicFolders} onOpen={vm.goTo} />
              )
            ) : null}

            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  {vm.shown.length > 0 ? (
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={(event) => vm.selectAll(event.target.checked)}
                      aria-label="Hepsini seç"
                      className="size-4 accent-primary"
                    />
                  ) : null}
                  <h2 className="text-xs font-semibold tracking-wide text-fg-muted uppercase">
                    {listTitle} <span className="font-normal tabular-nums">· {vm.shown.length}</span>
                  </h2>
                </div>
                {vm.query.trim().length >= 2 ? (
                  <p className="text-xs text-fg-muted">Ad, ders, konu ve PDF’lerin içinde (taranmışlarda el yazısında da) aranır.</p>
                ) : null}
              </div>
              {vm.shown.length === 0 && vm.searching ? (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong py-10 text-sm text-fg-muted" role="status">
                  <Spinner className="size-4 text-primary" />
                  Dosyaların içinde aranıyor…
                </div>
              ) : vm.shown.length === 0 ? (
                <EmptyState
                  icon={vm.query || vm.filtered ? SearchX : Upload}
                  title={vm.query || vm.filtered ? 'Eşleşen dosya yok' : 'Bu klasör boş'}
                  message={
                    vm.query || vm.filtered
                      ? 'Başka bir söz dene ya da filtreleri temizle.'
                      : 'Yükle’ye bas ya da dosyaları buraya sürükle: bu klasöre eklenir.'
                  }
                  action={vm.query || vm.filtered ? { label: 'Filtreleri temizle', onClick: vm.clearFilters } : { label: 'Dosya yükle', onClick: () => inputRef.current?.click() }}
                  className="rounded-xl border border-dashed border-border-strong py-10"
                />
              ) : vm.view === 'grid' ? (
                <FileGrid
                  files={vm.shown}
                  today={vm.today}
                  actions={actions}
                  selected={vm.selected}
                  onToggle={vm.toggleSelected}
                  snippetOf={vm.snippetOf}
                  thumbnailOf={vm.thumbnailOf}
                />
              ) : (
                <FileList
                  files={vm.shown}
                  today={vm.today}
                  actions={actions}
                  selected={vm.selected}
                  onToggle={vm.toggleSelected}
                  snippetOf={vm.snippetOf}
                  thumbnailOf={vm.thumbnailOf}
                />
              )}
            </section>

            <NotesBlock vm={vm} />
          </>
        )}

        <BulkBar files={vm.selectedFiles} actions={actions} onClear={vm.clearSelection} />

        {dragDepth > 0 ? (
          <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center bg-primary-muted/70 backdrop-blur-[1px]">
            <p className="flex items-center gap-2 rounded-2xl bg-surface px-4 py-3 text-sm font-semibold text-primary shadow-raised">
              <Upload className="size-4" aria-hidden />
              Bırak, {vm.crumbs.at(-1)?.label ?? 'Dosyalar'} klasörüne eklensin
            </p>
          </div>
        ) : null}
      </div>

      <FilePreviewDialog
        file={preview?.file ?? null}
        url={preview?.url ?? null}
        onClose={actions.closePreview}
        onDownload={() => preview && actions.download(preview.file)}
        actions={
          preview ? (
            <>
              {previewReading?.canScan ? (
                <Button variant="ghost" icon={ScanText} loading={actions.scanning.has(preview.file.id)} onClick={() => actions.scan(preview.file)}>
                  Şimdi tara
                </Button>
              ) : null}
              <AskMenuButton files={[preview.file]} actions={actions} side="top" />
            </>
          ) : null
        }
      />
      <UploadDialog
        drafts={dialog?.kind === 'upload' ? dialog.drafts : null}
        places={vm.places}
        initialDestination={actions.defaultDestination}
        onCancel={actions.closeDialog}
        onUpload={actions.upload}
      />
      <LinkDialog
        open={dialog?.kind === 'link'}
        places={vm.places}
        initialDestination={actions.defaultDestination}
        onCancel={actions.closeDialog}
        onSave={actions.addLink}
      />
      <MoveDialog files={dialog?.kind === 'move' ? dialog.files : null} places={vm.places} onCancel={actions.closeDialog} onMove={actions.move} />
      <CategoryDialog files={dialog?.kind === 'category' ? dialog.files : null} onCancel={actions.closeDialog} onPick={actions.setCategory} />
      <RenameFileDialog file={dialog?.kind === 'rename' ? dialog.file : null} onCancel={actions.closeDialog} onSave={actions.rename} />
    </Page>
  );
}
