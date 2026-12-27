import type { Verdict } from '@domain/progress';
import { coursePath, examPath, paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import {
  Badge,
  buttonStyles,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  Page,
  ProgressBar,
  Skeleton,
  type BadgeTone,
} from '@shared/ui';
import { ArrowLeft, GraduationCap, TrendingUp } from 'lucide-react';
import { Link } from 'react-router';
import { useProgressPage } from '../model/useProgressPage';

const VERDICT_BADGE: Record<Verdict, { label: string; tone: BadgeTone }> = {
  ahead: { label: 'Önde', tone: 'success' },
  on_track: { label: 'Yolunda', tone: 'success' },
  behind: { label: 'Geride', tone: 'danger' },
  unknown: { label: 'Veri az', tone: 'neutral' },
  no_exam: { label: 'Sınav yok', tone: 'neutral' },
};

const VERDICT_TEXT_TONE: Record<Verdict, string> = {
  ahead: 'text-success',
  on_track: 'text-success',
  behind: 'text-danger font-medium',
  unknown: 'text-fg-muted',
  no_exam: 'text-fg-muted',
};

export function ProgressPage() {
  const vm = useProgressPage();

  if (vm.error) {
    return (
      <Page title="Gidişat">
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      </Page>
    );
  }

  return (
    <Page
      title="Gidişat"
      description="Her ders için: kaç konunun döngüsü bitti, sıradaki sınava ne kadar kaldı ve son üç haftanın hızıyla yetişip yetişmediğin. Yeterli veri yoksa uydurulmaz."
      actions={
        <Link to={paths.notebook} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
          <ArrowLeft className="size-4" aria-hidden />
          Deftere dön
        </Link>
      }
    >
      {vm.isLoading ? (
        <div className="space-y-4" aria-busy>
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : vm.rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={TrendingUp}
            title="Henüz gidişat yok"
            message="İzlence yükleyip konular oluştuğunda burada ders ders durumunu görürsün."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {vm.rows.map((row) => {
            const badge = VERDICT_BADGE[row.verdict];
            return (
              <Card key={row.id} className={cn(row.verdict === 'behind' && 'border-danger/40')}>
                <CardHeader
                  title={row.courseLabel}
                  description={row.coverageLabel}
                  actions={
                    <>
                      {row.accuracyLabel ? <Badge tone="neutral">{row.accuracyLabel}</Badge> : null}
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      <Link to={coursePath(row.id)} className="text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
                        Derse git ›
                      </Link>
                    </>
                  }
                />
                <CardBody className="space-y-3 border-t border-border pt-4">
                  <div className="flex items-center gap-3">
                    <ProgressBar
                      value={row.coverage}
                      tone={row.verdict === 'behind' ? 'warning' : 'primary'}
                      label={row.coverageLabel}
                      className="h-2 flex-1"
                    />
                    <span className="shrink-0 text-xs font-medium text-fg-muted tabular-nums">
                      %{row.coveragePercent}
                    </span>
                  </div>

                  {row.examLabel ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
                      <span className="inline-flex items-center gap-2">
                        <GraduationCap className="size-3.5 text-fg-muted" aria-hidden />
                        {row.examLabel}
                      </span>
                      {row.nextExamId ? (
                        <Link
                          to={examPath(row.nextExamId)}
                          className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
                        >
                          Sınav modu ›
                        </Link>
                      ) : null}
                    </div>
                  ) : null}

                  <p className={cn('text-sm', VERDICT_TEXT_TONE[row.verdict])}>{row.message}</p>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </Page>
  );
}
