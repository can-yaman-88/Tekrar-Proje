import { TopicRow } from '@entities/topic';
import { paths, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Badge, buttonStyles, Card, CardBody, CardHeader, EmptyState, ErrorState, Page, Skeleton } from '@shared/ui';
import { ArrowLeft, Radar } from 'lucide-react';
import { Link } from 'react-router';
import { useReviewRadarPage } from '../model/useReviewRadarPage';

export function ReviewRadarPage() {
  const vm = useReviewRadarPage();

  if (vm.error) {
    return (
      <Page title="Tekrar radarı" width="wide">
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      </Page>
    );
  }

  return (
    <Page
      title="Tekrar radarı"
      description="Unutulmak üzere olanı gösterir. Tekrar günü gelen konunun görevi o gün Görevler ekranına düşer. Bir konuya tıklayarak son çalışmanı, güven puanını ve bütün tekrar geçmişini görebilirsin."
      width="wide"
      actions={
        <Link to={paths.notebook} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
          <ArrowLeft className="size-4" aria-hidden />
          Deftere dön
        </Link>
      }
    >
      {vm.isLoading ? (
        <div className="grid gap-5 lg:grid-cols-2" aria-busy>
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-56 w-full" />
        </div>
      ) : vm.isEmpty ? (
        <Card>
          <EmptyState
            icon={Radar}
            title="Radar boş"
            message="Konular çalışılmaya başlandıkça tekrar takvimi burada oluşur."
          />
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {vm.sections.map((section) => (
            <Card key={section.key} className={cn(section.key === 'due' && section.data.length > 0 && 'border-danger/40')}>
              <CardHeader
                title={section.title}
                description={section.hint}
                actions={
                  <Badge tone={section.key === 'due' && section.data.length > 0 ? 'danger' : 'neutral'}>
                    {section.data.length}
                  </Badge>
                }
              />
              <CardBody className="border-t border-border pt-4">
                {section.data.length === 0 ? (
                  <p className="py-2 text-sm text-fg-muted">Bu grupta konu yok.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {section.data.map((item) => (
                      <li key={item.id}>
                        <TopicRow model={item} to={topicPath(item.id)} />
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </Page>
  );
}
