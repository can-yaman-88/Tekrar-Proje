import { APP, APP_NAME } from '@domain/app-name';
import { OutsideAiButton } from '@entities/outside-ai';
import { assistantAskPath } from '@shared/config';
import { formatMinutes, formatShortDate } from '@shared/lib/date';
import { buttonStyles, Card, EmptyState, ErrorState, Page, SegmentedControl, Skeleton } from '@shared/ui';
import { Sparkles, Timer } from 'lucide-react';
import { Link } from 'react-router';
import { STUDY_RANGE_OPTIONS } from '../model/stats';
import { useStudyTimePage } from '../model/useStudyTimePage';
import { CoursesCard, DaysCard, SourcesCard } from './BreakdownPanels';
import { DailyGoalCard } from './DailyGoalCard';
import { DailyStackedChart } from './DailyStackedChart';
import { PatternCard } from './PatternCard';
import { SessionsCard } from './SessionsCard';

/**
 * All-clocks study time statistics: Tekrar's task stopwatch, Focus Timer and
 * manual entries combined across summaries, patterns, courses and stretches.
 */
export function StudyTimePage() {
  const vm = useStudyTimePage();

  const headerActions = (
    <>
      <Link to={assistantAskPath(vm.askText)} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
        <Sparkles className="size-4" aria-hidden />
        Asistana sor
      </Link>
      <OutsideAiButton text={vm.askText} size="sm" />
    </>
  );

  if (vm.error) {
    return (
      <Page title="Çalışma süreleri" actions={headerActions} width="wide">
        <ErrorState
          title={vm.error.title}
          message={vm.error.message}
          action={{ label: 'Tekrar dene', onClick: vm.retry }}
        />
      </Page>
    );
  }

  if (vm.isLoading) {
    return (
      <Page
        title="Çalışma süreleri"
        description={`${APP_NAME} kronometresi, Focus Timer ve elle girilen tüm sürelerin özeti.`}
        actions={headerActions}
        width="wide"
      >
        <div className="space-y-3" aria-busy>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 7 }, (_, index) => (
              <Skeleton key={index} className="h-20 w-full rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      </Page>
    );
  }

  const summary = vm.summary;
  const tiles = [
    { label: 'Bugün', value: formatMinutes(summary.todayMinutes), hint: null },
    { label: 'Bu hafta', value: formatMinutes(summary.weekMinutes), hint: null },
    { label: 'Bu ay', value: formatMinutes(summary.monthMinutes), hint: null },
    {
      label: 'Haftalık günlük ort.',
      value: formatMinutes(summary.weekDailyAverage),
      hint: `Pzt’den bugüne ${summary.weekDaysElapsed} gün`,
    },
    {
      label: 'Aylık günlük ort.',
      value: formatMinutes(summary.monthDailyAverage),
      hint: `Ay başından ${summary.monthDaysElapsed} gün`,
    },
    {
      label: 'Seri',
      value: `${summary.currentStreak} gün`,
      hint: `En uzun seri: ${summary.longestStreak} gün`,
    },
    {
      label: 'Oturum',
      value: String(summary.sessionCount),
      hint:
        summary.sessionCount > 0
          ? `Ort. ${formatMinutes(summary.averageSessionMinutes)}`
          : 'Bu aralıkta oturum yok',
    },
  ];

  return (
    <Page
      title="Çalışma süreleri"
      description={`${APP_NAME} kronometresi, Focus Timer ve elle girilen tüm sürelerin özeti.`}
      actions={headerActions}
      width="wide"
    >
      {!vm.hasAnyData ? (
        <Card>
          <EmptyState
            icon={Timer}
            title="Henüz çalışma süresi yok"
            message={`${APP.within} görev kronometresini kullandığında veya Focus Timer’dan oturum eşitlediğinde tüm çalışma istatistiklerin burada görünür.`}
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {/* Summary KPI tiles */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {tiles.map((tile) => (
              <div
                key={tile.label}
                className="rounded-xl border border-border bg-surface px-4 py-3 shadow-soft"
              >
                <p className="text-xs font-medium text-fg-muted">{tile.label}</p>
                <p className="mt-0.5 text-xl font-semibold tracking-tight text-fg tabular-nums sm:text-2xl">
                  {tile.value}
                </p>
                {tile.hint ? <p className="mt-0.5 text-xs text-fg-muted">{tile.hint}</p> : null}
              </div>
            ))}
          </div>

          {/* Browser-local daily goal */}
          <DailyGoalCard
            todayMinutes={summary.todayMinutes}
            goalMinutes={vm.goalMinutes}
            onSave={vm.setGoalMinutes}
          />

          {/* Range selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              label="Zaman aralığı"
              options={STUDY_RANGE_OPTIONS}
              value={vm.range}
              onChange={vm.setRange}
            />
            <p className="text-xs text-fg-muted tabular-nums">
              {formatShortDate(vm.rangeFrom)} – {formatShortDate(vm.today)} · {formatMinutes(summary.rangeTotalMinutes)}
            </p>
          </div>

          {!vm.hasRangeData ? (
            <Card>
              <EmptyState
                icon={Timer}
                title="Bu aralıkta kayıt yok"
                message="Seçili zaman aralığında ölçülen bir oturum yok. Daha geniş bir aralık seçerek önceki kayıtlarını inceleyebilirsin."
              />
            </Card>
          ) : (
            <>
              <DailyStackedChart series={vm.dailySeries} range={vm.range} />

              <PatternCard weekdays={vm.weekdays} timeOfDay={vm.timeOfDay} />

              {/* items-start: the course card keeps its own height instead of stretching to the day list's. */}
              <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
                <CoursesCard courses={vm.courses} />
                <div className="space-y-3">
                  <SourcesCard sources={vm.sources} />
                  <DaysCard
                    items={vm.days.items}
                    today={vm.today}
                    totalCount={vm.days.totalCount}
                    hasMore={vm.days.hasMore}
                    remaining={vm.days.remaining}
                    onShowMore={vm.days.showMore}
                  />
                </div>
              </div>

              <SessionsCard
                items={vm.sessions.items}
                totalCount={vm.sessions.totalCount}
                allRangeCount={vm.sessions.allRangeCount}
                hasMore={vm.sessions.hasMore}
                remaining={vm.sessions.remaining}
                onShowMore={vm.sessions.showMore}
                sourceFilter={vm.sessions.sourceFilter}
                onSourceFilter={vm.sessions.setSourceFilter}
                sourceCounts={vm.sessions.sourceCounts}
                sources={vm.sessions.sources}
                courseFilter={vm.sessions.courseFilter}
                onCourseFilter={vm.sessions.setCourseFilter}
                courseOptions={vm.sessions.courseOptions}
                onClearFilters={vm.sessions.clearFilters}
                onExportCsv={vm.sessions.exportCsv}
              />
            </>
          )}
        </div>
      )}
    </Page>
  );
}
