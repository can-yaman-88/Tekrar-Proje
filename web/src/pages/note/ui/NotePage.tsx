import {
  cleanTag,
  dailyLabel,
  type Note,
  NOTE_KIND_ICON,
  NOTE_KIND_LABEL,
  NOTE_KINDS,
  NOTE_TAG_MAX,
  NOTE_TITLE_MAX,
  NoteGlyph,
  noteDisplayTitle,
  noteViewsReady,
  NoteOriginBadge,
  NoteTypeBadge,
  placeOfNote,
  TagChip,
  type NoteKind,
} from '@entities/note';
import { NoteMenu, NoteMoveDialog, RenameNoteDialog } from '@features/file-library';
import { NoteEditor, type NoteEditorHandle, SaveStatus } from '@features/note-editor';
import { PdfPane, PdfPicker, quoteFromPdf } from '@features/note-pdf';
import { NotePropertiesEditor, SaveTemplateDialog } from '@features/note-properties';
import { SketchDialog } from '@features/note-sketch';
import { useFileLibrary } from '@entities/attachment';
import { VersionsPanel } from '@features/note-history';
import { NoteReviewDialog } from '@features/note-review';
import { CardFromNoteDialog, MistakeFromNoteDialog, SelectionToolbar, SelfTestCard } from '@features/note-selftest';
import { TaskLinesDialog } from '@features/note-tasks';
import { outsideButtonLabel, useOutsideConnections } from '@entities/outside-ai';
import { isModuleOpen } from '@domain/modules';
import { useHiddenModules } from '@entities/profile';
import { DailyNoteSummary } from '@widgets/study-notes';
import { LocalGraphPanel } from '@features/note-graph';
import { LinksPanel, NoteReader, OutlinePanel } from '@features/note-links';
import { assistantThreadPath, coursePath, filesPath, isHiddenPath, notePath, notesPath, paths, projectPagePath, projectPath, taskPath, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { formatLongDate, localDateOf } from '@shared/lib/date';
import { Button, Callout, Card, CardHeader, ErrorState, IconButton, Menu, MenuItem, SegmentedControl, Skeleton, Switch } from '@shared/ui';
import {
  ArrowLeft,
  BookOpenCheck,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Eye,
  FileText,
  FolderInput,
  Info,
  Layers,
  LayoutTemplate,
  ListChecks,
  Maximize2,
  MessageCircleQuestion,
  MessagesSquare,
  PencilLine,
  PenTool,
  Plug,
  Plus,
  SearchCheck,
  Sparkles,
  Star,
  StarOff,
  X,
} from 'lucide-react';
import { type KeyboardEvent, type ReactNode, type RefObject, Suspense, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { type EditorView, type NotePageModel, useNotePage } from '../model/useNotePage';
import { BesidePane, BesidePicker } from './BesidePane';
import { CanvasNoteView } from './CanvasNoteView';
import { ZenWriter } from './ZenWriter';

function BackLink() {
  const navigate = useNavigate();
  const location = useLocation();
  const canGoBack = location.key !== 'default';
  return (
    <button
      type="button"
      onClick={() => void (canGoBack ? navigate(-1) : navigate(paths.notes))}
      className="mb-4 inline-flex items-center gap-2 text-sm font-medium text-fg-muted hover:text-fg"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {canGoBack ? 'Geri' : 'Notlar'}
    </button>
  );
}

/** Notlar › Fizik II › Gauss yasası (or › Uygulama › Giriş akışı) — the hub, then the folders it sits in. */
function Crumbs({ note }: { note: Note }) {
  const crumbs =
    note.kind === 'daily'
      ? [
          { label: 'Notlar', to: paths.notes },
          { label: 'Günlük notlar', to: notesPath({ view: 'daily' }) },
        ]
      : note.projectId
        ? [
            { label: 'Notlar', to: paths.notes },
            { label: note.projectTitle ?? 'Proje', to: notesPath({ course: `project:${note.projectId}` }) },
            ...(note.projectPageId ? [{ label: note.projectPageTitle ?? 'Sayfa', to: projectPagePath(note.projectId, note.projectPageId) }] : []),
          ]
        : [
            { label: 'Notlar', to: paths.notes },
            ...(note.courseId ? [{ label: note.courseName ?? 'Ders', to: notesPath({ course: note.courseId }) }] : [{ label: 'Genel', to: notesPath({ course: 'general' }) }]),
            ...(note.topicId ? [{ label: note.topicTitle ?? 'Konu', to: filesPath(`topic:${note.topicId}`) }] : []),
          ];
  return (
    <nav aria-label="Notun yeri" className="flex flex-wrap items-center gap-1 text-sm text-fg-muted">
      {crumbs.map((crumb, index) => (
        <span key={crumb.to} className="inline-flex items-center gap-1">
          {index > 0 ? <ChevronRight className="size-3.5 text-fg-muted" aria-hidden /> : null}
          <Link to={crumb.to} className="hover:text-primary hover:underline">
            {crumb.label}
          </Link>
        </span>
      ))}
    </nav>
  );
}

/** A note's tags: each with its ×, and a field that takes new ones on Enter or a comma. */
function TagEditor({ note, onChange }: { note: Note; onChange: (tags: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const tags = draft.split(/[,\s]+/).map(cleanTag).filter(Boolean);
    setDraft('');
    if (tags.length > 0) onChange([...note.tags, ...tags]);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      add();
    } else if (event.key === 'Backspace' && draft === '' && note.tags.length > 0) {
      onChange(note.tags.slice(0, -1));
    }
  };
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {note.tags.map((tag) => (
        <span key={tag} className="inline-flex items-center">
          <Link to={notesPath({ tag })} className="rounded-md hover:opacity-80">
            <TagChip tag={tag} />
          </Link>
          <button type="button" onClick={() => onChange(note.tags.filter((one) => one !== tag))} className="-ml-0.5 rounded p-0.5 text-fg-muted hover:text-danger" aria-label={`${tag} etiketini kaldır`}>
            <X className="size-3" aria-hidden />
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value.slice(0, NOTE_TAG_MAX + 1))}
        onKeyDown={onKeyDown}
        onBlur={add}
        aria-label="Etiket ekle"
        placeholder={note.tags.length === 0 ? '+ etiket ekle' : '+'}
        className="h-6 w-28 rounded-md bg-transparent px-2 text-xs text-fg outline-none placeholder:text-fg-muted focus:bg-surface-muted"
      />
    </div>
  );
}

/** What kind the note is, its tags — and, for a day's note, the days before and after. */
function Properties({ vm, note }: { vm: NotePageModel; note: Note }) {
  const navigate = useNavigate();
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-surface px-3 py-2">
      {note.kind === 'daily' ? (
        <div className="flex items-center gap-1">
          <IconButton size="sm" icon={ChevronLeft} label="Önceki günlük not" disabled={!vm.days?.previous} onClick={() => vm.days?.previous && navigate(notePath(vm.days.previous))} />
          <NoteTypeBadge kind="daily" />
          <IconButton size="sm" icon={ChevronRight} label="Sonraki günlük not" disabled={!vm.days?.next} onClick={() => vm.days?.next && navigate(notePath(vm.days.next))} />
          <Button size="sm" variant="ghost" icon={CalendarPlus} onClick={() => void vm.actions.openDaily()}>
            Bugün
          </Button>
        </div>
      ) : (
        <Menu
          label="Notun türü"
          trigger={(props) => (
            <button {...props} type="button" className="inline-flex items-center gap-1 rounded-md hover:opacity-80" title="Türünü değiştir">
              <NoteTypeBadge kind={note.kind} always />
            </button>
          )}
        >
          {NOTE_KINDS.filter((kind): kind is Exclude<NoteKind, 'daily'> => kind !== 'daily').map((kind) => (
            <MenuItem key={kind} icon={NOTE_KIND_ICON[kind]} onSelect={() => vm.actions.setKind(note, kind)}>
              {NOTE_KIND_LABEL[kind]}
              {kind === note.kind ? <Check className="ml-auto size-3.5 text-fg-muted" aria-hidden /> : null}
            </MenuItem>
          ))}
        </Menu>
      )}
      <span className="hidden h-4 w-px bg-border sm:block" aria-hidden />
      <TagEditor note={note} onChange={(tags) => vm.actions.setTags(note, tags)} />
      {note.archivedAt ? (
        <span className="ml-auto text-xs text-warning">Arşivde</span>
      ) : null}
      {note.kind === 'daily' ? null : (
        <div className="w-full border-t border-border pt-2">
          <NotePropertiesEditor note={note} onChange={(properties) => vm.actions.setProperties(note, properties)} ready={noteViewsReady() !== false} />
        </div>
      )}
    </div>
  );
}

const VIEWS: { value: EditorView; label: string; icon?: typeof Eye }[] = [
  { value: 'write', label: 'Yaz', icon: PencilLine },
  { value: 'both', label: 'İkisi' },
  { value: 'preview', label: 'Önizle', icon: Eye },
];

/** The note being written: its name, the editor, how it reads beside it, and where the text is. */
function Writer({ vm, note, editor, reader }: { vm: NotePageModel; note: Note; editor: RefObject<NoteEditorHandle | null>; reader: RefObject<HTMLDivElement | null> }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        {vm.daily ? (
          <span className="min-w-0 flex-1 truncate text-lg font-semibold text-fg">{dailyLabel(note.dailyDate ?? '')}</span>
        ) : (
          <input
            value={vm.title}
            onChange={(event) => vm.setTitle(event.target.value)}
            maxLength={NOTE_TITLE_MAX}
            aria-label="Notun adı"
            placeholder="Notun adı"
            className="min-w-0 flex-1 bg-transparent text-lg font-semibold text-fg outline-none placeholder:text-fg-muted"
          />
        )}
        <label className="hidden items-center gap-2 text-xs text-fg-muted sm:inline-flex" title="İmlecin olmadığı satırlarda işaretleri gizler, formülleri çizer">
          Canlı önizleme
          <Switch label="Canlı önizleme" checked={vm.livePreview} onChange={vm.setLivePreview} />
        </label>
        <SegmentedControl<EditorView> label="Görünüm" value={vm.view} onChange={vm.setView} options={VIEWS} className="hidden sm:inline-flex" />
      </div>
      <div className={cn('grid', vm.view === 'both' && 'lg:grid-cols-2')}>
        {vm.view !== 'preview' ? (
          <Suspense fallback={<Skeleton className="m-4 h-[50dvh]" />}>
            <NoteEditor
              ref={editor}
              value={vm.body}
              onChange={vm.setBody}
              onSave={vm.saveNow}
              targets={vm.connections.world.targets}
              onFollowLink={vm.followLink}
              parts={vm.parts}
              livePreview={vm.livePreview}
              autoFocus
              className={cn(vm.view === 'both' && 'lg:border-r lg:border-border')}
            />
          </Suspense>
        ) : null}
        {vm.view !== 'write' ? (
          <div className={cn('min-w-0 px-4 py-4 sm:px-7', vm.view === 'both' && 'hidden lg:block')}>
            {vm.body.trim() ? (
              <NoteReader ref={reader} body={vm.body} world={vm.connections.world} source={note} />
            ) : (
              <p className="text-sm text-fg-muted italic">Önizleme burada görünür.</p>
            )}
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
        <Button icon={Check} size="sm" onClick={vm.finish}>
          Bitti
        </Button>
        <SaveStatus state={vm.autosave.state} problem={vm.autosave.problem} />
        <span className="ml-auto text-xs text-fg-muted tabular-nums">
          {vm.body.length.toLocaleString('tr-TR')} karakter · “/” blok menüsü · “[[” bağlantı · Ctrl+tık bağlantıyı açar
        </span>
      </div>
    </Card>
  );
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-t border-border px-4 py-3 text-xs first:border-t-0">
      <span className="shrink-0 text-fg-muted">{label}</span>
      <span className="min-w-0 text-right text-fg">{children}</span>
    </div>
  );
}

/** The assistant, the outline, the links, and where the note sits. */
function Side({
  vm,
  note,
  onExtractTasks,
  blanksShown,
  onToggleBlanks,
}: {
  vm: NotePageModel;
  note: Note;
  onExtractTasks: () => void;
  blanksShown: boolean;
  onToggleBlanks: () => void;
}) {
  const { actions, connections } = vm;
  const outside = useOutsideConnections();
  const hidden = useHiddenModules();
  const cardsOpen = isModuleOpen(hidden, 'cards');
  const [reviewing, setReviewing] = useState(false);
  const [templating, setTemplating] = useState(false);
  return (
    <div className="space-y-4">
      <OutlinePanel items={vm.outline} onJump={vm.jump} />
      <LinksPanel note={note} backlinks={connections.backlinks} mentions={connections.mentions} outgoing={connections.outgoing} />
      {isHiddenPath(paths.notesGraph, hidden) ? null : <LocalGraphPanel noteId={note.id} />}
      {note.kind === 'canvas' ? null : <SelfTestCard note={note} body={vm.current.body} allShown={blanksShown} onToggleAll={onToggleBlanks} />}
      <VersionsPanel note={note} current={vm.current} onRestore={vm.restore} />
      <Card>
        <CardHeader icon={Sparkles} title="Asistanla çalış" description="Not asistana # ile verilmiş gibi gider; asistan metnini okur." />
        {reviewing ? <NoteReviewDialog open onClose={() => setReviewing(false)} note={note} body={vm.current.body} onApply={(next) => vm.rewrite(next, 'assistant')} /> : null}
        <div className="grid gap-2 px-4 pb-4">
          {note.kind === 'canvas' ? null : (
            <Button variant="secondary" icon={SearchCheck} onClick={() => setReviewing(true)} className="justify-start">
              Feynman kontrolcüsü (blok blok)
            </Button>
          )}
          <Button variant="ghost" icon={MessagesSquare} onClick={() => actions.ask('check', [note])} className="justify-start">
            Asistanla sohbette kontrol ettir
          </Button>
          {vm.taskLineCount > 0 && !note.dailyDate ? (
            <Button variant="ghost" icon={ListChecks} onClick={onExtractTasks} className="justify-start">
              Satırlardan görev çıkar ({vm.taskLineCount})
            </Button>
          ) : null}
          <Button variant="secondary" icon={BookOpenCheck} onClick={() => actions.ask('summary', [note])} className="justify-start">
            Özetlet
          </Button>
          <Menu
            label="Daha fazla"
            align="start"
            trigger={(props) => (
              <Button {...props} variant="ghost" icon={MessageCircleQuestion} className="justify-start">
                {cardsOpen ? 'Soru sor, sınav ya da kart…' : 'Soru sor ya da sınav…'}
              </Button>
            )}
          >
            <MenuItem icon={MessageCircleQuestion} onSelect={() => actions.ask('ask', [note])}>
              Soru sor
            </MenuItem>
            <MenuItem icon={ListChecks} onSelect={() => actions.ask('quiz', [note])}>
              Mini sınav hazırlat
            </MenuItem>
            {cardsOpen ? (
              <MenuItem icon={Layers} onSelect={() => actions.ask('cards', [note])}>
                Kart çıkar
              </MenuItem>
            ) : null}
          </Menu>
          {hidden.includes('outside_assistant') ? null : (
            <Menu
              label="Dış yapay zekâyla"
              align="start"
              trigger={(props) => (
                <Button {...props} variant="ghost" icon={Plug} className="justify-start">
                  {outsideButtonLabel(outside.data)} çalış…
                </Button>
              )}
            >
              <MenuItem icon={SearchCheck} onSelect={() => actions.askOutside('check', [note])}>
                Kontrol ettir
              </MenuItem>
              <MenuItem icon={BookOpenCheck} onSelect={() => actions.askOutside('summary', [note])}>
                Özetlet
              </MenuItem>
              <MenuItem icon={ListChecks} onSelect={() => actions.askOutside('quiz', [note])}>
                Mini sınav hazırlat
              </MenuItem>
              {cardsOpen ? (
                <MenuItem icon={Layers} onSelect={() => actions.askOutside('cards', [note])}>
                  Kart çıkar
                </MenuItem>
              ) : null}
              <MenuItem icon={MessageCircleQuestion} onSelect={() => actions.askOutside('ask', [note])}>
                Soru sor
              </MenuItem>
            </Menu>
          )}
        </div>
      </Card>
      <Card>
        <CardHeader icon={Info} title="Bilgiler" />
        <div className="pb-2">
          <InfoRow label="Yeri">
            {note.projectId ? (
              <Link to={note.projectPageId ? projectPagePath(note.projectId, note.projectPageId) : projectPath(note.projectId)} className="hover:text-primary hover:underline">
                {placeOfNote(note)}
              </Link>
            ) : note.topicId ? (
              <Link to={topicPath(note.topicId)} className="hover:text-primary hover:underline">
                {placeOfNote(note)}
              </Link>
            ) : note.courseId ? (
              <Link to={coursePath(note.courseId)} className="hover:text-primary hover:underline">
                {placeOfNote(note)}
              </Link>
            ) : (
              'Genel'
            )}
          </InfoRow>
          {note.taskId ? (
            <InfoRow label="Görev">
              <Link to={taskPath(note.taskId)} className="hover:text-primary hover:underline">
                {note.taskTitle ?? 'Görev'}
              </Link>
            </InfoRow>
          ) : null}
          <InfoRow label="Nereden">
            <NoteOriginBadge origin={note.origin} />
          </InfoRow>
          {note.sourceThreadId ? (
            <InfoRow label="Sohbet">
              <Link to={assistantThreadPath(note.sourceThreadId)} className="inline-flex items-center gap-1 hover:text-primary hover:underline">
                <MessagesSquare className="size-3.5" aria-hidden />
                Geldiği sohbete git
              </Link>
            </InfoRow>
          ) : null}
          <InfoRow label="Oluşturuldu">{formatLongDate(localDateOf(note.createdAt))}</InfoRow>
          <InfoRow label="Son değişiklik">{formatLongDate(localDateOf(note.updatedAt))}</InfoRow>
        </div>
        {note.kind === 'daily' ? null : (
          <div className="flex flex-wrap gap-1 border-t border-border px-4 py-3">
            <Button size="sm" variant="ghost" icon={FolderInput} onClick={() => actions.openMove([note])}>
              Başka yere taşı
            </Button>
            {noteViewsReady() !== false ? (
              <Button size="sm" variant="ghost" icon={LayoutTemplate} onClick={() => setTemplating(true)}>
                Şablon olarak kaydet
              </Button>
            ) : null}
          </div>
        )}
        {templating ? <SaveTemplateDialog note={note} body={vm.current.body} onClose={() => setTemplating(false)} /> : null}
      </Card>
    </div>
  );
}

/** One note: read with its links and callouts, or written; its ties and the assistant beside it. */
function NoteScreen({ noteId }: { noteId: string }) {
  const editor = useRef<NoteEditorHandle | null>(null);
  const reader = useRef<HTMLDivElement | null>(null);
  const vm = useNotePage(noteId, { editor, reader });
  const { note } = vm;
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const besideId = params.get('yan');
  const zen = params.get('zen') === '1';
  const pdfId = params.get('pdf');
  const pdfPage = Number(params.get('s')) || null;
  const library = useFileLibrary(pdfId !== null);
  const pdfFile = pdfId ? library.data?.find((file) => file.id === pdfId && file.storagePath) : undefined;
  const [picking, setPicking] = useState(false);
  const [pickingPdf, setPickingPdf] = useState(false);
  const [sketching, setSketching] = useState(false);
  // A link straight into zen mode (?zen=1) opens the note for writing.
  if (zen && note && !vm.editing && note.kind !== 'canvas') vm.startEditing();
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const [extracting, setExtracting] = useState(false);
  const [blanksShown, setBlanksShown] = useState(false);
  const [selfTest, setSelfTest] = useState<{ kind: 'card' | 'mistake'; text: string } | null>(null);

  if (vm.isLoading) {
    return (
      <div className="mx-auto w-full max-w-7xl space-y-4 px-4 py-6 sm:px-6 lg:px-10 lg:py-8" aria-busy>
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (vm.error || !note) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 lg:py-8">
        <BackLink />
        <ErrorState
          title={vm.error?.title ?? 'Not bulunamadı'}
          message={vm.error?.message ?? 'Bu not silinmiş olabilir.'}
          action={vm.error ? { label: 'Tekrar dene', onClick: vm.retry } : undefined}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
      <BackLink />
      <Crumbs note={note} />
      <header className="mt-2 mb-3 flex items-start gap-3">
        <NoteGlyph className="mt-1" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight break-words text-fg sm:text-2xl">
            {vm.editing && !vm.daily ? vm.title || note.title : noteDisplayTitle(note)}
          </h1>
          {note.origin === 'own' ? null : (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <NoteOriginBadge origin={note.origin} />
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <IconButton icon={note.starredAt ? StarOff : Star} label={note.starredAt ? 'Yıldızı kaldır' : 'Yıldızla'} active={note.starredAt !== null} onClick={() => vm.star(note)} />
          <IconButton icon={Columns2} label={besideId ? 'Yan notu değiştir' : 'Yanına bir not aç'} active={besideId !== null} onClick={() => setPicking(true)} />
          <IconButton icon={FileText} label="PDF'i yanında aç" active={pdfId !== null} onClick={() => setPickingPdf(true)} />
          {note.kind === 'canvas' ? null : <IconButton icon={PenTool} label="Eskiz ekle" onClick={() => setSketching(true)} />}
          {note.kind === 'canvas' ? null : (
            <IconButton
              icon={Maximize2}
              label="Odak modu (zen)"
              onClick={() => {
                vm.startEditing();
                setParam('zen', '1');
              }}
            />
          )}
          {vm.editing || note.kind === 'canvas' ? null : (
            <Button variant="secondary" icon={PencilLine} onClick={vm.startEditing}>
              Düzenle
            </Button>
          )}
          <NoteMenu note={note} actions={vm.actions} onPage />
        </div>
      </header>
      <Properties vm={vm} note={note} />
      {note.dailyDate ? (
        <DailyNoteSummary date={note.dailyDate} onSendToCheckin={vm.sendToCheckin} taskLines={vm.taskLineCount} onExtractTasks={() => setExtracting(true)} />
      ) : null}

      {vm.draft ? (
        <Callout
          tone="warning"
          title="Kaydedilmemiş değişiklikler bulundu"
          className="mb-4"
          actions={
            <>
              <Button size="sm" onClick={vm.restoreDraft}>
                Geri getir
              </Button>
              <Button size="sm" variant="ghost" onClick={vm.dismissDraft}>
                Bırak
              </Button>
            </>
          }
        >
          Bu tarayıcıda, sunucuya ulaşmamış bir sürüm var ({new Date(vm.draft.at).toLocaleString('tr-TR')}).
        </Callout>
      ) : null}

      <div className={cn('grid gap-6 lg:items-start', besideId || pdfId ? 'xl:grid-cols-2' : 'lg:grid-cols-[minmax(0,1fr)_20rem]')}>
        {pdfId ? (
          <div className="min-w-0 xl:sticky xl:top-4 xl:order-first">
            {pdfFile?.storagePath ? (
              <Suspense fallback={<Skeleton className="h-[75dvh] w-full" />}>
                <div className="h-[75dvh]">
                  <PdfPane
                    key={pdfFile.id}
                    file={{ id: pdfFile.id, title: pdfFile.title, storagePath: pdfFile.storagePath }}
                    page={pdfPage}
                    onQuote={(text, page) => vm.appendBlock(quoteFromPdf(text, pdfFile, page))}
                    onClose={() => {
                      const next = new URLSearchParams(params);
                      next.delete('pdf');
                      next.delete('s');
                      setParams(next, { replace: true });
                    }}
                  />
                </div>
              </Suspense>
            ) : library.isPending ? (
              <Skeleton className="h-[75dvh] w-full" />
            ) : (
              <Card className="p-4 text-sm text-fg-muted">Bu PDF kütüphanede bulunamadı.</Card>
            )}
          </div>
        ) : null}
        <div className="min-w-0">
          {note.kind === 'canvas' ? (
            <CanvasNoteView note={note} />
          ) : vm.editing ? (
            <Writer vm={vm} note={note} editor={editor} reader={reader} />
          ) : (
            <Card className={cn('py-4 pr-5 pl-8 sm:py-6 sm:pr-7 sm:pl-10', blanksShown && 'clozes-shown')}>
              {note.body.trim() ? (
                <NoteReader ref={reader} body={note.body} world={vm.connections.world} source={note} />
              ) : (
                <button type="button" onClick={vm.startEditing} className="w-full rounded-xl border border-dashed border-border-strong px-4 py-10 text-sm text-fg-muted hover:border-primary hover:text-fg">
                  <Plus className="mx-auto mb-1 size-4" aria-hidden />
                  Bu not boş. Yazmaya başlamak için tıkla.
                </button>
              )}
            </Card>
          )}
        </div>
        {pdfId ? null : besideId && besideId !== note.id ? (
          <BesidePane
            key={besideId}
            noteId={besideId}
            onClose={() => setParam('yan', null)}
            onSwap={() => navigate(notePath(besideId, { beside: note.id }), { replace: true })}
          />
        ) : (
          <aside className="lg:sticky lg:top-4">
            <Side vm={vm} note={note} onExtractTasks={() => setExtracting(true)} blanksShown={blanksShown} onToggleBlanks={() => setBlanksShown((value) => !value)} />
          </aside>
        )}
      </div>
      {zen && vm.editing ? (
        <ZenWriter
          vm={vm}
          note={note}
          editor={editor}
          onExit={() => setParam('zen', null)}
        />
      ) : null}
      {pickingPdf ? (
        <PdfPicker
          topicId={note.topicId}
          courseId={note.courseId}
          projectId={note.projectId}
          projectPageId={note.projectPageId}
          onClose={() => setPickingPdf(false)}
          onPick={(file) => {
            setPickingPdf(false);
            const next = new URLSearchParams(params);
            next.set('pdf', file.id);
            next.delete('s');
            next.delete('yan');
            setParams(next, { replace: true });
          }}
        />
      ) : null}
      {sketching ? <SketchDialog place={{ topicId: note.topicId, courseId: note.courseId, projectId: note.projectId, projectPageId: note.projectPageId }} onClose={() => setSketching(false)} onDone={vm.appendBlock} /> : null}
      {picking ? (
        <BesidePicker
          current={note}
          onClose={() => setPicking(false)}
          onPick={(id) => {
            setPicking(false);
            setParam('yan', id);
          }}
        />
      ) : null}

      {vm.editing ? null : (
        <SelectionToolbar container={reader} onCard={(text) => setSelfTest({ kind: 'card', text })} onMistake={(text) => setSelfTest({ kind: 'mistake', text })} />
      )}
      {selfTest?.kind === 'card' ? <CardFromNoteDialog note={note} body={note.body} selected={selfTest.text} onClose={() => setSelfTest(null)} /> : null}
      {selfTest?.kind === 'mistake' ? <MistakeFromNoteDialog note={note} selected={selfTest.text} onClose={() => setSelfTest(null)} /> : null}
      {extracting ? <TaskLinesDialog open onClose={() => setExtracting(false)} note={note} body={vm.current.body} onLinked={(next) => vm.rewrite(next, 'tasks')} /> : null}
      <NoteMoveDialog actions={vm.actions} places={vm.places} />
      <RenameNoteDialog actions={vm.actions} />
    </div>
  );
}

/** A note of the library — the student's own, an answer kept, a day's note — on its own page. */
export function NotePage() {
  const { noteId = '' } = useParams<{ noteId: string }>();
  // A new note is a new screen: what was being written goes to the server as it closes.
  return <NoteScreen key={noteId} noteId={noteId} />;
}
