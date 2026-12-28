import { TopicRow } from '@entities/topic';
import { topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorState, Page, Skeleton } from '@shared/ui';
import { Radar } from 'lucide-react';
import { useReviewRadarPage } from '../model/useReviewRadarPage';

export function ReviewRadarPage() {
  const vm = useReviewRadarPage();

  if (vm.error) {
    return (
      <Page title="Zayıf konular" width="wide">
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      </Page>
    );
  }

  return (
    <Page
      title="Zayıf konular"
      description={
        vm.reviewsOpen
          ? 'Unutulmak üzere olan konular. Tekrar günü gelen konunun görevi o gün Bugün’e düşer. Konuya tıkla: son çalışman, güven puanın ve tekrar geçmişin açılır.'
          : 'Takıldığın ve henüz başlamadığın konular. Konuya tıkla: son çalışman ve güven puanın açılır.'
      }
      width="wide"
    >
      {vm.isLoading ? (
        <div className="grid gap-3 lg:grid-cols-2" aria-busy>
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-56 w-full" />
        </div>
      ) : vm.isEmpty ? (
        <Card>
          <EmptyState
            icon={Radar}
            title="Henüz zayıf konu yok"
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
                  <ul className="space-y-3">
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
