import { paths } from '@shared/config';
import { buttonStyles, ErrorState, Page, SegmentedControl, Skeleton } from '@shared/ui';
import { Radar, TrendingUp } from 'lucide-react';
import { Link } from 'react-router';
import { useNotebookPage, type NotebookTab } from '../model/useNotebookPage';
import { MistakesTab } from './MistakesTab';
import { ReviewsTab } from './ReviewsTab';

export function NotebookPage() {
  const vm = useNotebookPage();

  if (vm.error) {
    return (
      <Page title="Defter">
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      </Page>
    );
  }

  const dueNow = vm.reviews.counts.late + vm.reviews.counts.today;
  const tabs: { value: NotebookTab; label: string }[] = [
    { value: 'reviews', label: dueNow > 0 ? `Tekrarlar (${dueNow})` : 'Tekrarlar' },
    {
      value: 'mistakes',
      label: vm.mistakes.openCount > 0 ? `Takıldığım yerler (${vm.mistakes.openCount})` : 'Takıldığım yerler',
    },
  ];

  return (
    <Page
      title="Defter"
      description="Aralıklı tekrar takvimin ve çalışırken takıldığın yerlerin kaydı."
      actions={
        <>
          <Link to={paths.reviewRadar} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
            <Radar className="size-4" aria-hidden />
            Tekrar radarı
          </Link>
          <Link to={paths.progress} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
            <TrendingUp className="size-4" aria-hidden />
            Gidişat ›
          </Link>
        </>
      }
    >
      <div className="space-y-6">
        <SegmentedControl<NotebookTab>
          label="Defter bölümü"
          options={tabs}
          value={vm.tab}
          onChange={vm.onTab}
        />

        {vm.isLoading ? (
          <div className="space-y-3" aria-busy>
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-36 w-full" />
          </div>
        ) : vm.tab === 'reviews' ? (
          <ReviewsTab vm={vm} />
        ) : (
          <MistakesTab vm={vm} />
        )}
      </div>
    </Page>
  );
}
