import {
  assistantFoldersReady,
  type AssistantThread,
  cleanFolderName,
  useDeleteThread,
  useMoveThreads,
  useRenameFolder,
  useUpdateThread,
} from '@entities/assistant';
import { type OutsideHandoff, useOutsideHandoffs } from '@entities/outside-ai';
import { assistantThreadPath, paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { confirmAction } from '@shared/lib/confirm';
import { todayLocal } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { localStore } from '@shared/lib/storage';
import { showToast } from '@shared/lib/toast';
import { Button, Dialog, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, Skeleton, Spinner, TextField } from '@shared/ui';
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  Folder,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  MessageSquarePlus,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  PencilLine,
  Plug,
  Search,
  Trash2,
} from 'lucide-react';
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import { type Section, threadSections } from '../model/threadSections';

const FOLDED_KEY = 'tekrar.assistant.folded-groups';
/** A thread dragged onto a group header carries its id under this type. */
const DRAG_TYPE = 'application/x-tekrar-thread';
const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

/** Which sections are folded, remembered in this browser. */
function useFolded() {
  const [folded, setFolded] = useState<Set<string>>(() => new Set(localStore.get(FOLDED_KEY, [], isStringList)));
  const toggle = useCallback((key: string) => {
    setFolded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      localStore.set(FOLDED_KEY, [...next]);
      return next;
    });
  }, []);
  /** A renamed group keeps its fold. */
  const rename = useCallback((from: string, to: string) => {
    setFolded((current) => {
      if (!current.has(from)) return current;
      const next = new Set(current);
      next.delete(from);
      next.add(to);
      localStore.set(FOLDED_KEY, [...next]);
      return next;
    });
  }, []);
  return { folded, toggle, rename };
}

type FolderDialogState =
  | { mode: 'create'; threadIds: string[] }
  | { mode: 'rename'; folder: string }
  | null;

/**
 * Naming a group: a new one (with the conversations to put in it ticked) or
 * an existing one renamed. A name already in use joins that group.
 */
function FolderDialog({
  state,
  threads,
  folders,
  onClose,
  onRenamed,
}: {
  state: FolderDialogState;
  threads: readonly AssistantThread[];
  folders: readonly string[];
  onClose: () => void;
  onRenamed: (from: string, to: string) => void;
}) {
  const move = useMoveThreads();
  const rename = useRenameFolder();
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [shownState, setShownState] = useState<FolderDialogState>(null);
  if (state !== shownState) {
    setShownState(state);
    setName(state?.mode === 'rename' ? state.folder : '');
    setPicked(new Set(state?.mode === 'create' ? state.threadIds : []));
  }
  const clean = cleanFolderName(name);
  const candidates = threads.filter((thread) => !thread.archivedAt);
  const onError = (error: unknown) => showToast(describeError(error).message, 'danger');

  const submit = () => {
    if (!state || !clean) return;
    if (state.mode === 'rename') {
      if (clean !== state.folder) {
        rename.mutate({ from: state.folder, to: clean }, { onSuccess: () => onRenamed(`folder:${state.folder}`, `folder:${clean}`), onError });
      }
      onClose();
      return;
    }
    if (picked.size === 0) {
      showToast('Gruba en az bir sohbet seç: grup, içindeki sohbetlerle var olur.', 'info');
      return;
    }
    move.mutate(
      { threadIds: [...picked], folder: clean },
      { onSuccess: () => showToast(`${picked.size} sohbet "${clean}" grubunda.`, 'success'), onError },
    );
    onClose();
  };

  return (
    <Dialog
      open={state !== null}
      onClose={onClose}
      size="sm"
      title={state?.mode === 'rename' ? 'Grubu yeniden adlandır' : 'Yeni grup'}
      description={state?.mode === 'rename' ? 'Gruptaki bütün sohbetler yeni adın altına geçer.' : 'Grup, içine koyduğun sohbetlerle görünür; son sohbet çıkınca kendiliğinden kalkar.'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button onClick={submit} disabled={!clean} loading={move.isPending || rename.isPending}>
            {state?.mode === 'rename' ? 'Kaydet' : 'Grubu oluştur'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TextField
          label="Grubun adı"
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
          placeholder="Örn. Termodinamik vize"
          data-autofocus
          hint={clean && folders.includes(clean) && (state?.mode !== 'rename' || clean !== state.folder) ? 'Bu adda bir grup var; sohbetler ona katılır.' : undefined}
        />
        {state?.mode === 'create' && candidates.length > 0 ? (
          <fieldset className="space-y-2">
            <legend className="mb-1 text-xs font-medium text-fg">İçine koyulacak sohbetler</legend>
            <div className="max-h-64 space-y-0.5 overflow-y-auto rounded-lg border border-border p-1">
              {candidates.map((thread) => (
                <label key={thread.id} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-surface-hover">
                  <input
                    type="checkbox"
                    checked={picked.has(thread.id)}
                    onChange={() =>
                      setPicked((current) => {
                        const next = new Set(current);
                        if (next.has(thread.id)) next.delete(thread.id);
                        else next.add(thread.id);
                        return next;
                      })
                    }
                    className="size-4 accent-primary"
                  />
                  <span className="min-w-0 flex-1 truncate text-fg">{thread.title}</span>
                  {thread.folder ? <span className="shrink-0 truncate text-xs text-fg-muted">{thread.folder}</span> : null}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
      </form>
    </Dialog>
  );
}

function ThreadRow({
  thread,
  active,
  busy,
  handoff,
  folders,
  onNewFolder,
}: {
  thread: AssistantThread;
  active: boolean;
  /** Its answer is on its way. */
  busy: boolean;
  handoff?: OutsideHandoff;
  folders: readonly string[];
  onNewFolder: (threadId: string) => void;
}) {
  const update = useUpdateThread();
  const move = useMoveThreads();
  const remove = useDeleteThread();
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(thread.title);
  const onError = (error: unknown) => showToast(describeError(error).message, 'danger');
  const otherFolders = folders.filter((folder) => folder !== thread.folder);

  if (renaming) {
    return (
      <form
        className="px-1"
        onSubmit={(event) => {
          event.preventDefault();
          const value = title.trim();
          if (value && value !== thread.title) update.mutate({ threadId: thread.id, title: value.slice(0, 120) }, { onError });
          setRenaming(false);
        }}
      >
        <input
          autoFocus
          value={title}
          maxLength={120}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => setRenaming(false)}
          onKeyDown={(event) => event.key === 'Escape' && setRenaming(false)}
          aria-label="Sohbetin adı"
          className="h-8 w-full rounded-lg border border-primary bg-surface px-2 text-sm text-fg outline-none"
        />
      </form>
    );
  }
  return (
    <div
      draggable={!thread.archivedAt}
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, thread.id);
        event.dataTransfer.effectAllowed = 'move';
      }}
      className={cn('group flex items-center rounded-lg pr-1 transition-colors', active ? 'bg-primary-muted' : 'hover:bg-surface-hover')}
    >
      <NavLink
        to={assistantThreadPath(thread.id)}
        draggable={false}
        className={cn('min-w-0 flex-1 truncate px-3 py-2 text-sm', active ? 'font-medium text-primary' : 'text-fg')}
        title={thread.outsideClient ? `${thread.outsideClient} ile (MCP): ${thread.title}` : thread.title}
      >
        {thread.outsideClient ? <Plug className="mr-2 inline size-3.5 align-[-2px] text-primary" aria-label={`${thread.outsideClient} ile`} /> : null}
        {thread.title}
      </NavLink>
      {handoff?.status === 'done' ? (
        <span
          title={handoff.doneSummary ? `Claude yanıtladı: ${handoff.doneSummary}` : 'Claude yanıtladı'}
          className="mr-1 shrink-0 rounded-full bg-success-muted px-2 py-0.5 text-xs font-medium text-success"
        >
          Yanıtladı
        </span>
      ) : null}
      {busy ? <Spinner className="mr-1 size-3.5 text-primary" label="Cevap yazılıyor" /> : null}
      <Menu
        label={`${thread.title} için seçenekler`}
        trigger={(props) => (
          <IconButton {...props} icon={MoreHorizontal} size="sm" label="Seçenekler" className="size-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100" />
        )}
      >
        <MenuItem icon={PencilLine} onSelect={() => setRenaming(true)}>
          Yeniden adlandır
        </MenuItem>
        {!thread.archivedAt ? (
          <>
            <MenuSeparator />
            <MenuLabel>Gruba taşı</MenuLabel>
            {otherFolders.slice(0, 8).map((folder) => (
              <MenuItem key={folder} icon={FolderInput} onSelect={() => move.mutate({ threadIds: [thread.id], folder }, { onError })}>
                <span className="truncate">{folder}</span>
              </MenuItem>
            ))}
            <MenuItem icon={FolderPlus} onSelect={() => onNewFolder(thread.id)}>
              Yeni grup…
            </MenuItem>
            {thread.folder ? (
              <MenuItem icon={FolderMinus} onSelect={() => move.mutate({ threadIds: [thread.id], folder: null }, { onError })}>
                Gruptan çıkar
              </MenuItem>
            ) : null}
            <MenuSeparator />
          </>
        ) : null}
        <MenuItem
          icon={thread.archivedAt ? ArchiveRestore : Archive}
          onSelect={() => update.mutate({ threadId: thread.id, archived: !thread.archivedAt }, { onError })}
        >
          {thread.archivedAt ? 'Arşivden çıkar' : 'Arşivle'}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          icon={Trash2}
          tone="danger"
          onSelect={async () => {
            const ok = await confirmAction({
              title: 'Sohbet silinsin mi?',
              message: thread.outsideClient
                ? `"${thread.title}" ve içindeki bütün mesajlar silinir; ${thread.outsideClient} ile hazırlanan kartlar, sınavlar ve belgeler de bunların içinde. Uygulanmış planlar ve değişiklikler yerinde kalır.`
                : `"${thread.title}" ve içindeki bütün mesajlar silinir. Uygulanmış planlar ve değişiklikler yerinde kalır.`,
              confirmLabel: 'Sil',
              tone: 'danger',
            });
            if (!ok) return;
            remove.mutate(thread.id, {
              onSuccess: () => {
                if (active) navigate('/assistant');
              },
              onError,
            });
          }}
        >
          Sil
        </MenuItem>
      </Menu>
    </div>
  );
}

/** A section's header: folds it, and — for a group the student made — renames or takes it apart. Threads can be dropped on it. */
function SectionHeader({
  section,
  folded,
  hasActive,
  onToggle,
  onRename,
  onDropThread,
}: {
  section: Section;
  folded: boolean;
  hasActive: boolean;
  onToggle: () => void;
  onRename: (folder: string) => void;
  onDropThread: ((threadId: string) => void) | null;
}) {
  const renameFolder = useRenameFolder();
  const [over, setOver] = useState(false);
  const accepts = (event: DragEvent) => onDropThread !== null && event.dataTransfer.types.includes(DRAG_TYPE);
  const FolderIcon = folded ? Folder : FolderOpen;
  const { folder } = section;
  return (
    <div
      onDragOver={(event) => {
        if (!accepts(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        const threadId = event.dataTransfer.getData(DRAG_TYPE);
        if (!threadId || !onDropThread) return;
        event.preventDefault();
        onDropThread(threadId);
      }}
      className={cn('group/header flex items-center rounded-lg pr-1', over && 'bg-primary-muted ring-1 ring-primary/40')}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!folded}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left',
          section.folder ? 'text-xs font-semibold text-fg-muted hover:text-fg' : 'text-xs font-semibold tracking-wide text-fg-muted uppercase hover:text-fg',
        )}
      >
        <ChevronRight className={cn('size-3.5 shrink-0 transition-transform', !folded && 'rotate-90')} aria-hidden />
        {section.folder ? <FolderIcon className="size-3.5 shrink-0 text-fg-muted" aria-hidden /> : null}
        <span className="min-w-0 truncate">{section.label}</span>
        <span className="shrink-0 font-normal text-fg-muted tabular-nums">{section.threads.length}</span>
        {folded && hasActive ? <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-label="Açık sohbet bu grupta" /> : null}
      </button>
      {folder !== null ? (
        <Menu
          label={`${section.label} grubu için seçenekler`}
          trigger={(props) => (
            <IconButton {...props} icon={MoreHorizontal} size="sm" label="Grup seçenekleri" className="size-6 opacity-0 group-hover/header:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100" />
          )}
        >
          <MenuItem icon={PencilLine} onSelect={() => onRename(folder)}>
            Grubu yeniden adlandır
          </MenuItem>
          <MenuItem
            icon={FolderMinus}
            onSelect={async () => {
              const ok = await confirmAction({
                title: 'Grup kaldırılsın mı?',
                message: `"${section.label}" grubundaki ${section.threads.length} sohbet silinmez; gruptan çıkıp tarih sırasına döner.`,
                confirmLabel: 'Grubu kaldır',
              });
              if (ok) renameFolder.mutate({ from: folder, to: null }, { onError: (error) => showToast(describeError(error).message, 'danger') });
            }}
          >
            Grubu kaldır
          </MenuItem>
        </Menu>
      ) : null}
    </div>
  );
}

/**
 * The conversations: the groups the student made, each folding open and shut,
 * then the rest by when they last moved. A conversation goes into a group
 * from its menu or by dragging it onto the group's name.
 */
export function ThreadList({
  threads,
  busyIds,
  loading,
  activeId,
  showArchived,
  onToggleArchived,
  onNew,
  onHide,
  searchFocus = 0,
}: {
  threads: AssistantThread[];
  /** Conversations whose answer this tab is waiting on. */
  busyIds: ReadonlySet<string>;
  loading: boolean;
  activeId: string | null;
  showArchived: boolean;
  onToggleArchived: () => void;
  onNew: () => void;
  /** Wide screens: fold the list away to its rail. */
  onHide?: () => void;
  /** Changed to put the cursor in the search box (the rail's 🔍). */
  searchFocus?: number;
}) {
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searchFocus > 0) searchRef.current?.focus();
  }, [searchFocus]);
  const [dialog, setDialog] = useState<FolderDialogState>(null);
  const { folded, toggle, rename } = useFolded();
  const move = useMoveThreads();
  const handoffs = useOutsideHandoffs();
  const handoffByThread = useMemo(
    () => new Map((handoffs.data ?? []).map((row) => [row.threadId, row])),
    [handoffs.data],
  );
  const today = todayLocal();
  const term = search.trim().toLocaleLowerCase('tr');
  const folders = useMemo(() => [...new Set(threads.flatMap((thread) => (thread.folder ? [thread.folder] : [])))].sort((a, b) => a.localeCompare(b, 'tr')), [threads]);
  const sections = useMemo(() => {
    const shown = threads.filter(
      (thread) =>
        // An outside AI's conversations live on the Dış Asistan page, not here: one stays in the list only while it is
        // open, or when the student put it in a group of their own.
        !(thread.outsideClient && thread.id !== activeId && !thread.folder) &&
        (!term || thread.title.toLocaleLowerCase('tr').includes(term) || (thread.folder?.toLocaleLowerCase('tr').includes(term) ?? false)),
    );
    return threadSections(shown, today);
  }, [threads, term, today, activeId]);
  // How many outside AI conversations the list leaves to the Dış Asistan page (only those with something to show).
  const outsideCount = useMemo(
    () =>
      threads.filter(
        (thread) =>
          thread.outsideClient &&
          thread.id !== activeId &&
          !thread.folder &&
          (thread.activeLeafId !== null || handoffByThread.get(thread.id)?.status === 'done'),
      ).length,
    [threads, activeId, handoffByThread],
  );
  const onError = (error: unknown) => showToast(describeError(error).message, 'danger');
  const openCreate = (threadIds: string[]) => {
    if (assistantFoldersReady() === false) {
      showToast('Sohbet grupları için veritabanı güncellemesi gerekiyor (supabase db push). Güncellemeden sonra sayfayı yenile.', 'info');
      return;
    }
    setDialog({ mode: 'create', threadIds });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 p-3">
        <div className="flex items-center gap-2">
          <Button fullWidth icon={MessageSquarePlus} onClick={onNew} className="min-w-0 flex-1">
            Yeni sohbet
          </Button>
          {onHide ? (
            <IconButton icon={PanelLeftClose} label="Sohbet listesini gizle" onClick={onHide} className="hidden lg:inline-flex" />
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <label className="relative block min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-muted" aria-hidden />
            <input
              ref={searchRef}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Sohbetlerde ara"
              aria-label="Sohbetlerde ara"
              className="h-8 w-full rounded-lg border border-border bg-surface pr-2 pl-8 text-sm text-fg outline-none focus:border-primary"
            />
          </label>
          <IconButton icon={FolderPlus} size="sm" label="Yeni grup" title="Yeni grup: sohbetleri bir araya topla" onClick={() => openCreate(activeId ? [activeId] : [])} />
        </div>
      </div>
      {outsideCount > 0 ? (
        <Link
          to={paths.outsideAssistant}
          className="mx-3 mb-2 flex items-center gap-2 rounded-lg border border-border bg-surface-muted/50 px-3 py-2 text-xs text-fg-muted hover:border-primary/50 hover:text-fg"
        >
          <Plug className="size-3.5 shrink-0 text-fg-muted" aria-hidden />
          <span className="min-w-0 flex-1">
            Dış yapay zekâ sohbetleri ({outsideCount}) artık Dış Asistan'da
          </span>
          <ChevronRight className="size-3.5 shrink-0" aria-hidden />
        </Link>
      ) : null}
      <nav aria-label="Sohbetler" className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-3">
        {loading ? (
          Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="mx-1 h-7 rounded-lg" />)
        ) : sections.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-fg-muted">{search ? 'Eşleşen sohbet yok.' : 'Henüz sohbet yok.'}</p>
        ) : (
          sections.map((section) => {
            // A search opens every section; a folded one still shows the conversation on screen.
            const isFolded = !term && folded.has(section.key);
            const rows = isFolded ? section.threads.filter((thread) => thread.id === activeId) : section.threads;
            return (
              <section key={section.key} aria-label={section.label}>
                <SectionHeader
                  section={section}
                  folded={isFolded}
                  hasActive={section.threads.some((thread) => thread.id === activeId)}
                  onToggle={() => toggle(section.key)}
                  onRename={(folder) => setDialog({ mode: 'rename', folder })}
                  onDropThread={
                    section.key === 'archive' || assistantFoldersReady() === false
                      ? null
                      : (threadId) => {
                          const thread = threads.find((row) => row.id === threadId);
                          if (!thread || thread.archivedAt || thread.folder === section.folder) return;
                          move.mutate({ threadIds: [threadId], folder: section.folder }, { onError });
                        }
                  }
                />
                {rows.length > 0 ? (
                  <div className={cn('space-y-0.5', section.folder && 'ml-3 border-l border-border pl-2')}>
                    {rows.map((thread) => (
                      <ThreadRow
                        key={thread.id}
                        thread={thread}
                        active={thread.id === activeId}
                        busy={busyIds.has(thread.id)}
                        handoff={handoffByThread.get(thread.id)}
                        folders={folders}
                        onNewFolder={(id) => openCreate([id])}
                      />
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })
        )}
      </nav>
      <button
        type="button"
        onClick={onToggleArchived}
        className="flex items-center gap-2 border-t border-border px-4 py-3 text-xs text-fg-muted hover:text-fg"
      >
        <Archive className="size-3.5" aria-hidden />
        {showArchived ? 'Arşivi gizle' : 'Arşivi göster'}
      </button>
      <FolderDialog state={dialog} threads={threads} folders={folders} onClose={() => setDialog(null)} onRenamed={rename} />
    </div>
  );
}

/**
 * The list folded away, as a thin rail: show it again, start a new chat, or
 * search the conversations. A dot on the first button says an answer is
 * being written in a conversation not on screen.
 */
export function ThreadRail({
  className,
  busy,
  onShow,
  onSearch,
  onNew,
}: {
  className?: string;
  busy: boolean;
  onShow: () => void;
  onSearch: () => void;
  onNew: () => void;
}) {
  return (
    <nav aria-label="Sohbetler (gizli)" className={cn('w-13 shrink-0 flex-col items-center gap-1 border-r border-border bg-surface/60 py-3', className)}>
      <span className="relative">
        <IconButton icon={PanelLeftOpen} label="Sohbet listesini göster" onClick={onShow} />
        {busy ? (
          <span className="pointer-events-none absolute top-1 right-1 size-2 animate-pulse rounded-full bg-primary" title="Başka bir sohbette cevap yazılıyor" aria-hidden />
        ) : null}
      </span>
      <IconButton icon={MessageSquarePlus} label="Yeni sohbet" onClick={onNew} />
      <IconButton icon={Search} label="Sohbetlerde ara" onClick={onSearch} />
    </nav>
  );
}
