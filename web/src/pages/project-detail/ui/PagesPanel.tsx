import { MAS_PAGE_TITLE_MAX } from '@contracts/mas.contract';
import { PAGE_STATUS_LABEL } from '@entities/mas';
import { projectPagePath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Menu, MenuItem, MenuSeparator, Skeleton } from '@shared/ui';
import { ArrowDown, ArrowUp, CheckCircle2, Circle, FileText, MoreHorizontal, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { ProjectDetailModel } from '../model/useProjectDetailPage';

/** Sayfalar: the project's parts, as a course has topics — each its own page with writing, files and tasks. */
export function PagesPanel({ vm }: { vm: ProjectDetailModel }) {
  const [title, setTitle] = useState('');
  const { pageActions } = vm;
  const add = () => {
    if (pageActions.add(vm.projectId, title, vm.pages)) setTitle('');
  };
  return (
    <section aria-labelledby="pages-title" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <FileText className="size-[18px] text-primary" aria-hidden />
        <h2 id="pages-title" className="font-mono text-sm font-semibold tracking-wide text-fg uppercase">
          Sayfalar <span className="text-fg-subtle">· {vm.pages.length}</span>
        </h2>
        <form
          className="ml-auto flex min-w-0 items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={MAS_PAGE_TITLE_MAX}
            placeholder="Yeni sayfa (ör. bir kitap, bir modül)"
            aria-label="Yeni sayfanın adı"
            className="h-9 w-64 max-w-full min-w-0 rounded-lg border border-border bg-background/70 px-3 text-[13px] text-fg placeholder:text-fg-subtle focus-visible:border-primary focus-visible:outline-none"
          />
          <button type="submit" aria-label="Sayfa ekle" className="grid size-9 shrink-0 place-items-center rounded-lg border border-primary/60 text-primary hover:bg-primary-muted">
            <Plus className="size-4" aria-hidden />
          </button>
        </form>
      </div>
      {vm.pagesLoading ? (
        <Skeleton className="h-20 w-full rounded-xl" />
      ) : vm.pages.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-4 text-[13px] text-fg-subtle">
          Sayfa yok. Okuma projesinde her kitap, bir uygulamada her modül bir sayfa olabilir: kendi notu, dosyaları ve görevleri olur.
        </p>
      ) : (
        <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {vm.pages.map((page, index) => {
            const counts = vm.pageCounts.get(page.id) ?? { open: 0, done: 0 };
            const done = page.status === 'done';
            return (
              <li key={page.id} className={cn('group flex items-center gap-2 rounded-xl border border-border bg-surface p-3 shadow-soft hover:border-border-strong', done && 'opacity-70')}>
                <button
                  type="button"
                  onClick={() => pageActions.toggleDone(page)}
                  aria-label={done ? `${page.title}: yeniden aç` : `${page.title}: bitti`}
                  aria-pressed={done}
                  className="grid size-7 shrink-0 place-items-center rounded-md text-fg-subtle hover:text-primary"
                >
                  {done ? <CheckCircle2 className="size-4 text-primary" aria-hidden /> : <Circle className="size-4" aria-hidden />}
                </button>
                <Link to={projectPagePath(vm.projectId, page.id)} className="min-w-0 flex-1">
                  <span className={cn('block truncate text-sm font-medium text-fg', done && 'line-through decoration-fg-subtle')}>{page.title}</span>
                  <span className="block truncate text-xs text-fg-muted">
                    {PAGE_STATUS_LABEL[page.status]} · {counts.open} açık · {counts.done} bitti
                  </span>
                </Link>
                <Menu
                  label={`${page.title} işlemleri`}
                  trigger={(props) => (
                    <button {...props} aria-label={`${page.title} işlemleri`} className="grid size-7 shrink-0 place-items-center rounded-md text-fg-subtle opacity-70 group-hover:opacity-100 hover:bg-surface-hover">
                      <MoreHorizontal className="size-4" aria-hidden />
                    </button>
                  )}
                >
                  {index > 0 ? (
                    <MenuItem icon={ArrowUp} onSelect={() => pageActions.move(page, vm.pages, -1)}>
                      Yukarı taşı
                    </MenuItem>
                  ) : null}
                  {index < vm.pages.length - 1 ? (
                    <MenuItem icon={ArrowDown} onSelect={() => pageActions.move(page, vm.pages, 1)}>
                      Aşağı taşı
                    </MenuItem>
                  ) : null}
                  <MenuItem icon={done ? RotateCcw : CheckCircle2} onSelect={() => pageActions.toggleDone(page)}>
                    {done ? 'Yeniden aç' : 'Bitti olarak işaretle'}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem icon={Trash2} onSelect={() => void pageActions.deletePage(page)}>
                    Sil
                  </MenuItem>
                </Menu>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
