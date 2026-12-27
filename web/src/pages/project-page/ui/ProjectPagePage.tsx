import { MAS_PAGE_BODY_MAX, MAS_PAGE_TITLE_MAX } from '@contracts/mas.contract';
import { describeFile, FileGlyph, type LibraryFile } from '@entities/attachment';
import { MasTaskRow, PAGE_STATUS_LABEL, projectVars, type MasTask } from '@entities/mas';
import { LinkDialog, ProjectNotes, UploadDialog } from '@features/file-library';
import { InlineTitle } from '@features/mas-goal-planner';
import { SaveBadge } from '@features/mas-project-room';
import { MasCompactAdd, MasTaskDialog } from '@features/mas-task-form';
import { MasTimerButton } from '@features/mas-timer';
import { filePath, filesPath, paths, projectPagePath, projectPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { Button, EmptyState, ErrorState, Menu, MenuItem, SegmentedControl, Skeleton } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  FileUp,
  FolderOpen,
  Inbox,
  Link2,
  MoreHorizontal,
  RotateCcw,
  Trash2,
  Zap,
} from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { type ProjectPageModel, useProjectPagePage } from '../model/useProjectPagePage';

type Mode = 'write' | 'read';
const MODES = [
  { value: 'write' as const, label: 'Yaz' },
  { value: 'read' as const, label: 'Oku' },
];

/** Projeler › P1 › a page: its writing, its files and its tasks — as a topic is in a course. */
export function ProjectPagePage() {
  const { projectId = '', pageId = '' } = useParams();
  return <PageRoom key={pageId} projectId={projectId} pageId={pageId} />;
}

function PageRoom({ projectId, pageId }: { projectId: string; pageId: string }) {
  const vm = useProjectPagePage(projectId, pageId);
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>('write');

  if (vm.error) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <ErrorState title="Sayfa yüklenemedi" message={describeError(vm.error).message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      </div>
    );
  }
  if (vm.isLoading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-8 sm:px-6 lg:px-10">
        <Skeleton className="h-10 w-72 rounded-xl" />
        <Skeleton className="h-80 w-full rounded-2xl" />
      </div>
    );
  }
  if (!vm.page) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <EmptyState icon={FileText} title="Sayfa bulunamadı" message="Silinmiş olabilir." />
        <p className="mt-4 text-center">
          <Link to={vm.project ? projectPath(vm.project.id) : paths.projects} className="text-sm text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
            Projeye dön
          </Link>
        </p>
      </div>
    );
  }

  const page = vm.page;
  const done = page.status === 'done';
  const { fileActions } = vm;
  const dialog = fileActions.dialog;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-10 lg:py-8" style={projectVars(vm.project?.color ?? null)}>
      <header className="space-y-3">
        <nav aria-label="Sayfanın yeri" className="flex flex-wrap items-center gap-1 text-sm text-fg-muted">
          <Link to={paths.projects} className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft className="size-4" aria-hidden /> Projeler
          </Link>
          <ChevronRight className="size-3.5 text-fg-muted" aria-hidden />
          <Link to={projectPath(vm.projectId)} className="hover:text-fg">
            {vm.project?.title ?? 'Proje'}
          </Link>
        </nav>
        <div className="flex flex-wrap items-start gap-3">
          <FileText className="mt-2 size-6 shrink-0 text-[var(--project)]" aria-hidden />
          <div className="min-w-0 flex-1">
            <InlineTitle
              value={page.title}
              label="Sayfanın adı"
              maxLength={MAS_PAGE_TITLE_MAX}
              onSave={vm.rename}
              className={cn('font-mono text-2xl font-bold tracking-tight text-fg', done && 'line-through decoration-border-strong')}
            />
            <p className="text-sm text-fg-muted">
              {PAGE_STATUS_LABEL[page.status]} · {vm.split.pool.length + vm.split.dated.length} açık görev · {vm.files.length} dosya
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant={done ? 'secondary' : 'primary'} icon={done ? RotateCcw : CheckCircle2} onClick={vm.toggleDone}>
              {done ? 'Yeniden aç' : 'Bitti'}
            </Button>
            <Menu
              label="Sayfa işlemleri"
              trigger={(props) => (
                <button {...props} aria-label="Sayfa işlemleri" className="grid size-10 place-items-center rounded-xl border border-border text-fg-muted hover:text-fg">
                  <MoreHorizontal className="size-4" aria-hidden />
                </button>
              )}
            >
              <MenuItem icon={FolderOpen} onSelect={() => void navigate(filesPath(`ppage:${vm.pageId}`))}>
                Dosyalar'da aç
              </MenuItem>
              <MenuItem icon={Trash2} onSelect={() => void vm.remove()}>
                Sayfayı sil
              </MenuItem>
            </Menu>
          </div>
        </div>
      </header>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="page-body-title" className="neon-panel space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="page-body-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
              Sayfa
            </h2>
            <SaveBadge state={vm.body.state} />
            <SegmentedControl label="Sayfa görünümü" options={MODES} value={mode} onChange={setMode} className="ml-auto" />
          </div>
          {mode === 'write' ? (
            <textarea
              value={vm.body.text}
              onChange={(event) => vm.body.change(event.target.value)}
              onBlur={vm.body.flush}
              maxLength={MAS_PAGE_BODY_MAX}
              aria-label="Sayfanın yazısı"
              placeholder={'Bu sayfanın notları: kararlar, alıntılar, ilerleme, komutlar… (markdown)'}
              className="min-h-[24rem] w-full resize-y rounded-xl border border-border bg-background/70 px-3 py-3 font-mono text-xs leading-relaxed text-fg placeholder:text-fg-muted focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none"
            />
          ) : vm.body.text.trim() ? (
            <div className="min-h-[24rem] rounded-xl border border-border bg-background/40 px-4 py-3">
              <Markdown>{vm.body.text}</Markdown>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-xs text-fg-muted">Sayfa boş.</p>
          )}
        </section>

        <div className="space-y-6">
          <TasksBlock vm={vm} />
          <section aria-labelledby="page-files-title" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <FolderOpen className="size-[18px] text-fg-muted" aria-hidden />
              <h2 id="page-files-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
                Dosyalar <span className="text-fg-muted">· {vm.files.length}</span>
              </h2>
              <span className="ml-auto flex gap-2">
                <Button size="sm" variant="ghost" icon={Link2} onClick={fileActions.openLink}>
                  Link
                </Button>
                <Button size="sm" variant="secondary" icon={FileUp} onClick={() => inputRef.current?.click()} loading={fileActions.uploading > 0}>
                  Yükle
                </Button>
              </span>
            </div>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="application/pdf,image/*"
              className="hidden"
              onChange={(event) => {
                fileActions.pickFiles(Array.from(event.target.files ?? []));
                event.target.value = '';
              }}
            />
            {vm.filesLoading ? (
              <Skeleton className="h-20 w-full rounded-xl" />
            ) : vm.files.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-3 py-4 text-xs text-fg-muted">
                Bu sayfanın dosyası yok. PDF, görsel ya da link ekle; Dosyalar › Projeler altında da görünür.
              </p>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
                {vm.files.map((file) => (
                  <FileLine key={file.id} file={file} />
                ))}
              </ul>
            )}
          </section>
          <ProjectNotes projectId={vm.projectId} pageId={vm.pageId} />
        </div>
      </div>

      <nav aria-label="Sayfalar arasında" className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        {vm.previous ? (
          <Link to={projectPagePath(vm.projectId, vm.previous.id)} className="inline-flex max-w-[45%] items-center gap-1 truncate text-sm text-fg-muted hover:text-primary">
            <ChevronLeft className="size-4 shrink-0" aria-hidden /> {vm.previous.title}
          </Link>
        ) : (
          <span />
        )}
        {vm.next ? (
          <Link to={projectPagePath(vm.projectId, vm.next.id)} className="inline-flex max-w-[45%] items-center gap-1 truncate text-sm text-fg-muted hover:text-primary">
            {vm.next.title} <ChevronRight className="size-4 shrink-0" aria-hidden />
          </Link>
        ) : null}
      </nav>

      <MasTaskDialog
        open={vm.taskDialog.open}
        onClose={vm.closeTask}
        projects={vm.projects}
        task={vm.taskDialog.open ? vm.taskDialog.task : null}
        projectId={vm.projectId}
        defaults={vm.taskDialog.open ? vm.taskDialog.defaults : {}}
        pages={vm.allPages}
      />
      <UploadDialog
        drafts={dialog?.kind === 'upload' ? dialog.drafts : null}
        places={vm.places}
        initialDestination={fileActions.defaultDestination}
        onCancel={fileActions.closeDialog}
        onUpload={fileActions.upload}
      />
      <LinkDialog
        open={dialog?.kind === 'link'}
        places={vm.places}
        initialDestination={fileActions.defaultDestination}
        onCancel={fileActions.closeDialog}
        onSave={fileActions.addLink}
      />
    </div>
  );
}

function FileLine({ file }: { file: LibraryFile }) {
  return (
    <li>
      <Link to={filePath(file.id)} className="flex items-center gap-3 px-3 py-3 hover:bg-surface-hover/60">
        <FileGlyph file={file} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-fg">{file.title}</span>
          <span className="block truncate text-xs text-fg-muted">{describeFile(file)}</span>
        </span>
      </Link>
    </li>
  );
}

/** The page's tasks: on a day first, then in the pool — with "⚡ Bugüne çek" and the stopwatch. */
function TasksBlock({ vm }: { vm: ProjectPageModel }) {
  const project = vm.project;
  const row = (task: MasTask, extra: ReactNode = null) => (
    <li key={task.id}>
      <MasTaskRow
        task={task}
        project={project ?? undefined}
        showProject={false}
        today={vm.today}
        showDate
        milestone={null}
        measuredMinutes={vm.measured.get(task.id) ?? null}
        onStatus={vm.setStatus}
        onMove={vm.moveTo}
        onEdit={(one) => vm.openTask(one)}
        weekDays={vm.daysAhead}
        dayLabel={vm.dayLabel}
        timer={
          <>
            {extra}
            <MasTimerButton task={task} />
          </>
        }
      />
    </li>
  );
  return (
    <section aria-labelledby="page-tasks-title" className="space-y-3">
      <h2 id="page-tasks-title" className="flex items-center gap-2 font-mono text-sm font-semibold tracking-wide text-fg uppercase">
        <Inbox className="size-[18px] text-fg-muted" aria-hidden /> Görevler
      </h2>
      <MasCompactAdd key={vm.pageId} defaults={{ projectId: vm.projectId, pageId: vm.pageId, scheduledDate: null }} placeholder="Bu sayfaya iş ekle (havuza)…" />
      {vm.tasksLoading ? (
        <Skeleton className="h-24 w-full rounded-xl" />
      ) : vm.split.dated.length + vm.split.pool.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-3 py-4 text-xs text-fg-muted">Bu sayfada açık iş yok.</p>
      ) : (
        <>
          {vm.split.dated.length > 0 ? (
            <>
              <p className="flex items-center gap-2 font-mono text-xs tracking-wider text-fg-muted uppercase">
                <CalendarDays className="size-3.5" aria-hidden /> Takvimde
              </p>
              <ul className="neon-panel divide-y divide-border overflow-hidden">{vm.split.dated.map((task) => row(task))}</ul>
            </>
          ) : null}
          {vm.split.pool.length > 0 ? (
            <>
              <p className="flex items-center gap-2 font-mono text-xs tracking-wider text-fg-muted uppercase">
                <Inbox className="size-3.5" aria-hidden /> Havuzda
              </p>
              <ul className="neon-panel divide-y divide-border overflow-hidden">
                {vm.split.pool.map((task) =>
                  row(
                    task,
                    <button
                      type="button"
                      onClick={() => vm.moveTo(task, vm.today)}
                      aria-label={`${task.title}: bugüne çek`}
                      title="Bugüne çek"
                      className="grid size-7 shrink-0 place-items-center rounded-md text-fg-muted hover:bg-primary-muted hover:text-primary"
                    >
                      <Zap className="size-3.5" aria-hidden />
                    </button>,
                  ),
                )}
              </ul>
            </>
          ) : null}
        </>
      )}
    </section>
  );
}
