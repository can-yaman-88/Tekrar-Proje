import { PlanWeekButton } from '@features/weekly-plan';
import { useWeeklySummary, WeekBarChart } from '@features/weekly-summary';
import { OutsideAiButton } from '@entities/outside-ai';
import { cn } from '@shared/lib/cn';
import { assistantAskPath, backlogPath, paths, topicPath } from '@shared/config';
import { Button, buttonStyles, Card, CardHeader, ErrorState, IconButton, Page, ProgressBar, Skeleton } from '@shared/ui';
import { BarChart3, ChevronLeft, ChevronRight, Clock, Gauge, RefreshCcw, Tags, TrendingDown } from 'lucide-react';
import { Link } from 'react-router';
import { WeekCardsCard } from './WeekCardsCard';


export function WeeklySummaryPage() {
  const vm = useWeeklySummary();

  return (
    <Page
      title={vm.weekLabel}
      description={`${vm.rangeLabel} · haftanın dürüst özeti`}
      width="wide"
      actions={
        <div className="flex items-center gap-1">
          {vm.isCurrentWeek ? null : (
            <Button variant="ghost" size="sm" onClick={vm.onThisWeek}>
              Bu hafta
            </Button>
          )}
          <IconButton icon={ChevronLeft} label="Önceki hafta" disabled={!vm.canGoBack} onClick={vm.onPreviousWeek} />
          <IconButton icon={ChevronRight} label="Sonraki hafta" disabled={vm.isCurrentWeek} onClick={vm.onNextWeek} />
        </div>
      }
    >
      {vm.error ? (
        <ErrorState title={vm.error.title} message={vm.error.message} action={{ label: 'Tekrar dene', onClick: vm.retry }} />
      ) : vm.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-56 w-full" />
        </div>
      ) : (
        <div className="space-y-3">
          <Card className="p-4">
            <p className="text-lg font-medium text-fg">{vm.headline}</p>
            <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {vm.stats.map((stat) => (
                <div key={stat.label}>
                  <dt className="text-xs text-fg-muted">{stat.label}</dt>
                  <dd className="text-2xl font-semibold text-fg tabular-nums">{stat.value}</dd>
                </div>
              ))}
            </dl>
          </Card>

          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Card>
              <CardHeader icon={BarChart3} title="Gün gün çalışma" />
              <div className="px-4 pb-4">
                <WeekBarChart
                  days={vm.days}
                  caption={
                    vm.hasMeasuredTime
                      ? 'Sütunlar zamanlayıcıyla ve Focus Timer’la ölçülen süre; altındaki sayı o gün biten görev.'
                      : 'Süre tutulmadığı için sütunlar biten görevlerin tahmini süresi.'
                  }
                />
              </div>
            </Card>

            <Card>
              <CardHeader icon={Clock} title="Derslere göre süre" description="Görev zamanlayıcısı ve Focus Timer birlikte." />
              {vm.courses.length === 0 ? (
                <p className="border-t border-border px-4 py-4 text-sm text-fg-muted">Bu hafta ölçülen süre yok.</p>
              ) : (
                <ul className="space-y-3 border-t border-border px-4 py-4">
                  {vm.courses.map((course) => (
                    <li key={course.id} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="truncate text-fg">{course.label}</span>
                        <span className="shrink-0 font-medium text-fg tabular-nums">{course.minutesLabel}</span>
                      </div>
                      <ProgressBar value={course.ratio} label={`${course.label}: ${course.minutesLabel}`} />
                      {course.topicsLabel ? <p className="text-xs text-fg-muted">{course.topicsLabel}</p> : null}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <Card>
              <CardHeader icon={Tags} title="Etiketlere göre" />
              {vm.groups.length === 0 ? (
                <p className="border-t border-border px-4 py-4 text-sm text-fg-muted">Bu hafta görev yoktu.</p>
              ) : (
                <ul className="divide-y divide-border border-t border-border">
                  {vm.groups.map((group) => (
                    <li key={group.group} className="flex items-center justify-between px-4 py-3 text-sm">
                      <span className="text-fg">{group.label}</span>
                      <span className={cn('tabular-nums', group.completed === group.total ? 'text-success' : 'text-fg-muted')}>
                        {group.completed}/{group.total}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <CardHeader
                icon={Gauge}
                title="Tahmin – gerçek"
                description="Plan bu sürelere göre kuruluyor; sapma büyükse haftalık plan da kayar."
              />
              {vm.calibration.length === 0 ? (
                <p className="border-t border-border px-4 py-4 text-sm text-fg-muted">
                  Karşılaştırma için bir türden en az iki ölçülmüş oturum gerekiyor.
                </p>
              ) : (
                <table className="w-full border-t border-border text-sm">
                  <thead>
                    <tr className="text-left text-xs text-fg-muted">
                      <th scope="col" className="px-4 py-2 font-medium">Tür</th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">Tahmin</th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">Gerçek</th>
                      <th scope="col" className="px-4 py-2 text-right font-medium">Sapma</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {vm.calibration.map((row) => (
                      <tr key={row.label}>
                        <th scope="row" className="px-4 py-2 text-left font-normal text-fg">
                          {row.label} <span className="text-xs text-fg-muted">({row.samples})</span>
                        </th>
                        <td className="px-2 py-2 text-right text-fg-muted tabular-nums">{row.estimated} dk</td>
                        <td className="px-2 py-2 text-right text-fg tabular-nums">{row.actual} dk</td>
                        <td
                          className={cn(
                            'px-4 py-2 text-right font-medium tabular-nums',
                            row.drift > 5 ? 'text-warning' : row.drift < -5 ? 'text-success' : 'text-fg-muted',
                          )}
                        >
                          {row.drift > 0 ? `+${row.drift}` : row.drift}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>

            <Card>
              <CardHeader icon={TrendingDown} title="Zorlandığın konular" />
              {vm.struggling.length === 0 ? (
                <p className="border-t border-border px-4 py-4 text-sm text-fg-muted">Bu hafta zayıflayan konu yok.</p>
              ) : (
                <ul className="divide-y divide-border border-t border-border">
                  {vm.struggling.map((topic) => (
                    <li key={topic.id}>
                      <Link
                        to={topicPath(topic.id)}
                        className="block px-4 py-3 transition-colors hover:bg-surface-hover"
                      >
                        <p className="text-sm font-medium text-fg">{topic.title}</p>
                        <p className="text-xs text-fg-muted">{topic.detail}</p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {vm.reviewsOpen ? (
              <Card>
                <CardHeader icon={RefreshCcw} title="Gelecek haftanın tekrarları" />
                {vm.nextWeek.length === 0 ? (
                  <p className="border-t border-border px-4 py-4 text-sm text-fg-muted">Gelecek hafta için planlanmış tekrar yok.</p>
                ) : (
                  <ul className="divide-y divide-border border-t border-border">
                    {vm.nextWeek.map((topic) => (
                      <li key={topic.id}>
                        <Link
                          to={topicPath(topic.id)}
                          className="block px-4 py-3 transition-colors hover:bg-surface-hover"
                        >
                          <p className="text-sm font-medium text-fg">{topic.title}</p>
                          <p className="text-xs text-fg-muted">{topic.detail}</p>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            ) : null}

            {vm.cardsOpen ? <WeekCardsCard weekStart={vm.weekStart} weekEnd={vm.weekEnd} /> : null}

            <Card className="md:col-span-2 xl:col-span-2">
              <CardHeader title="Sonraki adım" description="Özet bir karar için: gelecek haftayı buna göre kur, birikeni temizle." />
              <div className="flex flex-wrap gap-2 px-4 pb-4">
                <PlanWeekButton week="next" label="Gelecek haftayı planla" />
                <Link to={backlogPath} className={buttonStyles({ variant: 'secondary' })}>
                  Biriken işleri gözden geçir
                </Link>
                <Link to={paths.progress} className={buttonStyles({ variant: 'secondary' })}>
                  Gidişata bak
                </Link>
                <Link
                  to={assistantAskPath('Bu haftamı değerlendir: nerede geride kaldım, gelecek hafta neye ağırlık vermeliyim?')}
                  className={buttonStyles({ variant: 'ghost' })}
                >
                  Asistanla değerlendir
                </Link>
                <OutsideAiButton text="Bu haftamı değerlendir: nerede geride kaldım, gelecek hafta neye ağırlık vermeliyim?" variant="ghost" />
              </div>
            </Card>
          </div>
        </div>
      )}
    </Page>
  );
}
