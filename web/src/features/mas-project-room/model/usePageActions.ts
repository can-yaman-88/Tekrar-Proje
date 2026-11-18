import { MAS_PAGES_PER_PROJECT } from '@contracts/mas.contract';
import { useCreateMasPage, useDeleteMasPage, useUpdateMasPage, type MasProjectPage } from '@entities/mas';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { useCallback } from 'react';

const onError = (error: Error) => showToast(`${describeError(error).message} Değişiklik geri alındı.`, 'danger');

/** A project's pages: added at the end, renamed, marked done, moved up or down, deleted (tasks and files stay). */
export function usePageActions() {
  const create = useCreateMasPage();
  const update = useUpdateMasPage();
  const remove = useDeleteMasPage();

  const add = useCallback(
    (projectId: string, title: string, pages: readonly MasProjectPage[]): string | null => {
      if (!title.trim()) return null;
      if (pages.length >= MAS_PAGES_PER_PROJECT) {
        showToast(`Bir projede en fazla ${MAS_PAGES_PER_PROJECT} sayfa olabilir.`, 'danger');
        return null;
      }
      const id = crypto.randomUUID();
      const position = pages.reduce((max, page) => Math.max(max, page.position), -1) + 1;
      create.mutate({ id, projectId, title, position }, { onError });
      return id;
    },
    [create],
  );

  const rename = useCallback(
    (page: MasProjectPage, title: string) => {
      if (!title.trim() || title.trim() === page.title) return;
      update.mutate({ id: page.id, changes: { title } }, { onError });
    },
    [update],
  );

  const toggleDone = useCallback(
    (page: MasProjectPage) => update.mutate({ id: page.id, changes: { status: page.status === 'done' ? 'active' : 'done' } }, { onError }),
    [update],
  );

  /** One step up or down among the project's pages (the two swap places). */
  const move = useCallback(
    (page: MasProjectPage, pages: readonly MasProjectPage[], step: -1 | 1) => {
      const ordered = [...pages].sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
      const index = ordered.findIndex((one) => one.id === page.id);
      const other = ordered[index + step];
      if (index < 0 || !other) return;
      // Positions may repeat (pages added at once): the order on screen is made explicit first.
      ordered.forEach((one, at) => {
        const position = one.id === page.id ? index + step : one.id === other.id ? index : at;
        if (one.position !== position) update.mutate({ id: one.id, changes: { position } }, { onError });
      });
    },
    [update],
  );

  const deletePage = useCallback(
    async (page: MasProjectPage): Promise<boolean> => {
      const ok = await confirmAction({
        title: 'Sayfa silinsin mi?',
        message: `"${page.title}" ve yazısı silinir. Görevleri ve dosyaları projede kalır.`,
        confirmLabel: 'Sil',
        tone: 'danger',
      });
      if (ok) remove.mutate(page.id, { onError });
      return ok;
    },
    [remove],
  );

  return { add, rename, toggleDone, move, deletePage };
}

export type PageActions = ReturnType<typeof usePageActions>;
