import { PROJECT_STATUS_LABEL, projectVars } from '@entities/mas';
import { MasProjectDialog } from '@features/mas-project-editor';
import { AnchorStrip, FreezeDialog, LinkShelf, Scratchpad } from '@features/mas-project-room';
import { MasTaskDialog } from '@features/mas-task-form';
import { ProjectNotes } from '@features/file-library';
import { filesPath, paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { Button, EmptyState, ErrorState, Menu, MenuItem, Skeleton } from '@shared/ui';
import { ArrowLeft, CheckCircle2, FolderKanban, FolderOpen, MoreHorizontal, Pencil, Plus, RotateCcw } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { useProjectDetailPage } from '../model/useProjectDetailPage';
import { EffortPanel } from './EffortPanel';
import { MonthPanel } from './MonthPanel';
import { PagesPanel } from './PagesPanel';
import { TaskColumns } from './TaskColumns';

/** Projeler › one project: its own room. */
export function ProjectDetailPage() {
  const { projectId = '' } = useParams();
  return <ProjectRoom key={projectId} projectId={projectId} />;
}

function ProjectRoom({ projectId }: { projectId: string }) {
  const vm = useProjectDetailPage(projectId);
  const project = vm.project;

  if (vm.error) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <ErrorState title="Proje yüklenemedi" message={describeError(vm.error).message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      </div>
    );
  }
  if (vm.isLoading) {
    return (
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6 lg:px-10">
        <Skeleton className="h-10 w-64 rounded-xl" />
        <Skeleton className="h-36 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }
  if (!project) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <EmptyState icon={FolderKanban} title="Proje bulunamadı" message="Silinmiş ya da başka bir hesaba ait olabilir." />
        <p className="mt-4 text-center">
          <Link to={paths.projects} className="text-sm text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
            Projelere dön
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-10 lg:py-8" style={projectVars(project.color)}>
      <header className="space-y-3">
        <Link to={paths.projects} className="inline-flex items-center gap-2 text-sm font-medium text-fg-muted hover:text-fg">
          <ArrowLeft className="size-4" aria-hidden /> Projeler
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h1 className="flex min-w-0 items-center gap-3 font-mono text-2xl font-bold tracking-tight sm:text-2xl">
              <span className="size-3 shrink-0 rounded-full bg-[var(--project)] neon:shadow-[0_0_12px_var(--project)]" aria-hidden />
              <span className="truncate">{project.title}</span>
              {vm.handle ? (
                <span className="inline-flex h-6 shrink-0 items-center rounded-md border border-primary/40 px-2 font-mono text-xs font-semibold text-primary">{vm.handle}</span>
              ) : null}
            </h1>
            <p className="text-sm text-fg-muted">
              {PROJECT_STATUS_LABEL[project.status]} · {vm.pages.length} sayfa · {vm.links.length} bağlantı
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={filesPath(`project:${project.id}`)}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm text-fg-muted hover:border-primary hover:text-primary"
            >
              <FolderOpen className="size-4" aria-hidden /> Dosyalar
            </Link>
            <Button icon={Plus} onClick={() => vm.openTask(null, { projectId: project.id, scheduledDate: vm.today })}>
              Görev
            </Button>
            <Menu
              label="Proje işlemleri"
              trigger={(props) => (
                <button {...props} aria-label="Proje işlemleri" className="grid size-10 place-items-center rounded-xl border border-border text-fg-muted hover:text-fg">
                  <MoreHorizontal className="size-4" aria-hidden />
                </button>
              )}
            >
              <MenuItem icon={Pencil} onSelect={vm.openProjectDialog}>
                Adı, rengi, durumu
              </MenuItem>
              {project.status === 'completed' ? (
                <MenuItem icon={RotateCcw} onSelect={() => vm.setProjectStatus('active')}>
                  Yeniden aç
                </MenuItem>
              ) : (
                <MenuItem icon={CheckCircle2} onSelect={() => vm.setProjectStatus('completed')}>
                  Tamamlandı olarak işaretle
                </MenuItem>
              )}
            </Menu>
          </div>
        </div>
      </header>

      <AnchorStrip project={project} onFreeze={vm.openFreeze} onWake={() => vm.freeze.wake(project)} busy={vm.freeze.busy} />
      <LinkShelf projectId={project.id} links={vm.links} />

      <div className={cn('grid gap-4', 'xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]')}>
        <MonthPanel vm={vm} />
        <EffortPanel vm={vm} />
      </div>

      <PagesPanel vm={vm} />

      <ProjectNotes projectId={project.id} />

      <TaskColumns
        project={project}
        dated={vm.split.dated}
        pool={vm.split.pool}
        recentDone={vm.split.recentDone}
        loading={vm.tasksLoading}
        today={vm.today}
        daysAhead={vm.daysAhead}
        dayLabel={vm.dayLabel}
        freestDay={vm.freestDay}
        pageTitle={vm.pageTitle}
        measured={vm.measured}
        onStatus={vm.setStatus}
        onMove={vm.moveTo}
        onEdit={(task) => vm.openTask(task)}
        onAdd={() => vm.openTask(null, { projectId: project.id, scheduledDate: vm.today })}
      />

      <Scratchpad projectId={project.id} pages={vm.pages} />

      <MasTaskDialog
        open={vm.taskDialog.open}
        onClose={vm.closeTask}
        projects={vm.projects}
        task={vm.taskDialog.open ? vm.taskDialog.task : null}
        projectId={project.id}
        milestones={vm.milestoneOptions}
        defaults={vm.taskDialog.open ? vm.taskDialog.defaults : {}}
        pages={vm.allPages}
      />
      <MasProjectDialog open={vm.projectDialog} onClose={vm.closeProjectDialog} project={project} projects={vm.projects} />
      <FreezeDialog
        project={project}
        open={vm.freezeOpen}
        onClose={vm.closeFreeze}
        suggestedUntil={vm.sleep?.until ?? null}
        examNote={vm.sleep?.note ?? null}
        openDated={vm.split.dated.length}
        onFreeze={(until, next) => vm.freeze.sleep(project, until, next)}
      />
    </div>
  );
}
