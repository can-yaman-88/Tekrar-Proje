import { paths, topicPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { Badge, buttonStyles, Card, EmptyState, ProgressBar } from '@shared/ui';
import { Calendar, ChevronRight, Radar } from 'lucide-react';
import { Link } from 'react-router';
import type { NotebookController, ReviewRow } from '../model/useNotebookPage';

const MEMORY_TONE = {
  new: 'primary',
  fresh: 'success',
  fading: 'warning',
  due: 'warning',
  overdue: 'warning',
} as const;

export function ReviewsTab({ vm }: { vm: NotebookController }) {
  const { reviews } = vm;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-3">
        <StatCard
          value={reviews.counts.late}
          label="Geciken"
          tone={reviews.counts.late > 0 ? 'warning' : 'muted'}
        />
        <StatCard
          value={reviews.counts.today}
          label="Bugün"
          tone={reviews.counts.today > 0 ? 'primary' : 'muted'}
        />
        <StatCard value={reviews.counts.week} label="Bu hafta" tone="muted" />
      </div>

      {reviews.sections.length === 0 ? (
        <Card className="pb-6">
          <EmptyState
            icon={Calendar}
            title="Önümüzdeki iki haftada tekrar yok"
            message={
              reviews.studiedTopics === 0
                ? 'Bir görevi bitirdiğinde ya da değerlendirme yazdığında konu tekrar takvimine girer; günü gelince görevi kendiliğinden düşer.'
                : 'Takvimdeki konuların tekrarı daha ileride. Hepsini Zayıf konular’da görebilirsin.'
            }
          />
          <div className="flex justify-center">
            <Link to={paths.reviewRadar} className={buttonStyles({ variant: 'secondary' })}>
              <Radar className="size-4" aria-hidden />
              Zayıf konular
            </Link>
          </div>
        </Card>
      ) : (
        <div className="space-y-3">
          {reviews.sections.map((section) => (
            <section key={section.key} className="space-y-3" aria-label={section.title}>
              <header className="flex items-center justify-between px-1">
                <h2
                  className={cn(
                    'text-xs font-semibold tracking-wide uppercase',
                    section.key === 'late' ? 'text-warning' : 'text-fg-muted',
                  )}
                >
                  {section.title}
                </h2>
                <span className="text-xs font-medium text-fg-muted tabular-nums">{section.rows.length}</span>
              </header>
              <ul className="space-y-3">
                {section.rows.map((row) => (
                  <li key={row.id}>
                    <ReviewCard row={row} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {reviews.sections.length > 0 ? (
        <div>
          <Link
            to={paths.reviewRadar}
            className="inline-flex items-center gap-1 text-sm font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
          >
            Bütün konular: tekrar radarı ›
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function ReviewCard({ row }: { row: ReviewRow }) {
  return (
    <Link
      to={topicPath(row.id)}
      aria-label={`${row.title}, ${row.dueLabel}. Ayrıntı için tıkla.`}
      className={cn(
        'block rounded-xl border bg-surface p-4 shadow-soft transition-colors hover:border-border-strong',
        row.isLate ? 'border-warning/50' : 'border-border',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="truncate text-xs text-fg-muted">
            {[row.courseLabel, row.weekLabel].filter(Boolean).join(' · ')}
          </p>
          <p className="text-sm font-semibold text-fg">{row.title}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge tone={row.isLate ? 'warning' : 'neutral'}>{row.dueLabel}</Badge>
          <ChevronRight className="size-4 text-fg-muted" aria-hidden />
        </div>
      </div>

      <div className="mt-3 space-y-2">
        <div className="flex items-center gap-3">
          <ProgressBar
            value={row.elapsed}
            tone={MEMORY_TONE[row.memory]}
            label={`Tekrar aralığının yüzde ${row.elapsedPercent}'i geçti`}
            className="h-1.5 flex-1"
          />
          <span className="shrink-0 text-xs text-fg-muted tabular-nums">%{row.elapsedPercent}</span>
        </div>
        <p className="text-xs text-fg-muted">{row.lastLabel}</p>
        <p className="text-xs text-fg-muted">{row.scheduleLabel}</p>
      </div>
    </Link>
  );
}

function StatCard({
  value,
  label,
  tone,
}: {
  value: number;
  label: string;
  tone: 'warning' | 'primary' | 'muted';
}) {
  return (
    <Card className="flex flex-col items-center justify-center px-3 py-4 text-center">
      <span
        className={cn(
          'text-2xl font-semibold tabular-nums',
          tone === 'warning' ? 'text-warning' : tone === 'primary' ? 'text-primary' : 'text-fg',
        )}
      >
        {value}
      </span>
      <span className="mt-0.5 text-xs text-fg-muted">{label}</span>
    </Card>
  );
}
