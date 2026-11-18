import { MasProjectDialog } from '@features/mas-project-editor';
import { paths } from '@shared/config';
import { describeError } from '@shared/lib/errors';
import { Button, Callout, EmptyState, ErrorState, Skeleton } from '@shared/ui';
import { CheckCircle2, FolderKanban, Plus, Rocket, Snowflake, Zap } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import type { ProjectCard } from '../model/projects';
import { useProjectsPage } from '../model/useProjectsPage';
import { ProjectCardView } from './ProjectCardView';

/**
 * Projeler — the workshop: each side project with where it was left, this
 * month's goal and week, and the time it took. The cockpit (MAS) runs the
 * days; here each project keeps its own memory, pages, links and pool.
 */
export function ProjectsPage() {
  const vm = useProjectsPage();
  const [showDone, setShowDone] = useState(false);
  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <p className="font-mono text-xs tracking-[0.3em] text-fg-subtle uppercase">MAS · Üretim atölyesi</p>
          <h1 className="font-mono text-3xl font-bold tracking-tight">
            <span className="neon-text">Projeler</span>
            <span className="text-fg-subtle">_</span>
          </h1>
          <p className="text-sm text-fg-muted">Her projenin kendi hafızası: nerede kaldın, bu ayın hedefi, sayfaları, bağlantıları ve havuzu.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to={paths.mas}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm text-fg-muted hover:border-primary hover:text-primary"
          >
            <Rocket className="size-4" aria-hidden /> MAS kokpiti
          </Link>
          <Button icon={Plus} onClick={vm.newProject}>
            Yeni proje
          </Button>
        </div>
      </header>

      {vm.workshopMissing ? (
        <Callout tone="warning" title="Veritabanı güncellemesi gerekiyor">
          Proje sayfaları, bağlantılar ve MAS sayacı için `npx supabase db push` çalıştırıp sayfayı yenile.
        </Callout>
      ) : null}

      {vm.error ? (
        <ErrorState title="Projeler yüklenemedi" message={describeError(vm.error).message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      ) : vm.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-64 rounded-2xl" />
          ))}
        </div>
      ) : vm.total === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="Henüz proje yok"
          message="Bir yan proje, okuma ya da spor programı aç: hedefi, sayfaları ve havuzu burada tutulur."
          action={{ label: 'Yeni proje', onClick: vm.newProject }}
        />
      ) : (
        <>
          <Group icon={<Zap className="size-[18px] text-primary" aria-hidden />} title="Aktif" cards={vm.groups.active} empty="Aktif proje yok." />
          {vm.groups.paused.length > 0 ? (
            <Group icon={<Snowflake className="size-[18px] text-fg-muted" aria-hidden />} title="Dondurulmuş · sınav uykusunda" cards={vm.groups.paused} />
          ) : null}
          {vm.groups.completed.length > 0 ? (
            <section className="space-y-3">
              <button
                type="button"
                onClick={() => setShowDone((value) => !value)}
                aria-expanded={showDone}
                className="flex items-center gap-2 font-mono text-sm font-semibold tracking-wide text-fg-muted uppercase hover:text-fg"
              >
                <CheckCircle2 className="size-[18px]" aria-hidden /> Tamamlanan · {vm.groups.completed.length}
              </button>
              {showDone ? (
                <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {vm.groups.completed.map((card) => (
                    <ProjectCardView key={card.project.id} card={card} />
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </>
      )}

      <MasProjectDialog open={vm.dialog.open} onClose={vm.closeDialog} project={vm.dialog.project} projects={vm.projects} />
    </div>
  );
}

function Group({ icon, title, cards, empty }: { icon: ReactNode; title: string; cards: readonly ProjectCard[]; empty?: string }) {
  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 font-mono text-sm font-semibold tracking-wide text-fg uppercase">
        {icon} {title} <span className="text-fg-subtle">· {cards.length}</span>
      </h2>
      {cards.length === 0 && empty ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-4 text-[13px] text-fg-subtle">{empty}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((card) => (
            <ProjectCardView key={card.project.id} card={card} />
          ))}
        </ul>
      )}
    </section>
  );
}
