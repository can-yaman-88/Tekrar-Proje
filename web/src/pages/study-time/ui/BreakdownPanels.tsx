import type { IsoDate } from '@contracts/enums.contract';
import { STUDY_SOURCE_LABEL } from '@entities/study-time';
import { coursePath, topicPath } from '@shared/config';
import { formatDayShort, formatMinutes, formatRelativeDay } from '@shared/lib/date';
import { Button, Card, CardBody, CardHeader, ProgressBar } from '@shared/ui';
import { BookOpen, CalendarDays, Layers } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { STUDY_SOURCES, type CourseBreakdownRow, type DailyPoint, type SourceSummaryRow } from '../model/stats';
import { SOURCE_COLOR } from './sourcePalette';

const INITIAL_TOPICS_SHOWN = 4;

export interface CoursesCardProps {
  courses: readonly CourseBreakdownRow[];
}

/** Courses ranked by minutes with topics, "Konu geneli" and a final "Konu dışı" row. */
export function CoursesCard({ courses }: CoursesCardProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const toggleExpanded = (key: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <Card>
      <CardHeader icon={BookOpen} title="Derslere göre" description="Ders ve konulara göre harcanan toplam süre." />
      {courses.length === 0 ? (
        <p className="border-t border-border px-4 py-4 text-sm text-fg-muted">Bu aralıkta kayıtlı süre yok.</p>
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {courses.map((course) => {
            const key = course.courseId ?? 'no-course';
            const pct = Math.round(course.share * 100);
            const isOpen = expanded.has(key);
            const shownTopics = isOpen ? course.topics : course.topics.slice(0, INITIAL_TOPICS_SHOWN);
            const hiddenCount = course.topics.length - shownTopics.length;

            return (
              <li key={key} className="space-y-2 px-4 py-4">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  {course.courseId !== null ? (
                    <Link
                      to={coursePath(course.courseId)}
                      className="min-w-0 truncate font-medium text-fg hover:text-primary hover:underline"
                    >
                      {course.label}
                    </Link>
                  ) : (
                    <span className="min-w-0 truncate font-medium text-fg-muted">{course.label}</span>
                  )}
                  <span className="shrink-0 text-right tabular-nums">
                    <span className="font-semibold text-fg">{formatMinutes(course.minutes)}</span>
                    <span className="ml-2 text-xs text-fg-muted">%{pct}</span>
                    <span className="ml-2 text-xs text-fg-muted">· {course.sessions} oturum</span>
                  </span>
                </div>

                <ProgressBar value={course.share} label={`${course.label}: ${formatMinutes(course.minutes)} (%${pct})`} />

                {shownTopics.length > 0 ? (
                  <ul className="space-y-1 pl-3 pt-0.5 text-xs">
                    {shownTopics.map((topic) => (
                      <li key={topic.topicId ?? 'no-topic'} className="flex items-baseline justify-between gap-2">
                        {topic.topicId !== null ? (
                          <Link
                            to={topicPath(topic.topicId)}
                            className="min-w-0 truncate text-fg-muted hover:text-primary hover:underline"
                          >
                            {topic.title}
                          </Link>
                        ) : (
                          <span className="min-w-0 truncate text-fg-muted">{topic.title}</span>
                        )}
                        <span className="shrink-0 text-fg-muted tabular-nums">
                          {formatMinutes(topic.minutes)} · {topic.sessions}
                        </span>
                      </li>
                    ))}
                    {hiddenCount > 0 ? (
                      <li>
                        <button
                          type="button"
                          onClick={() => toggleExpanded(key)}
                          className="text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
                        >
                          +{hiddenCount} konu daha göster
                        </button>
                      </li>
                    ) : isOpen && course.topics.length > INITIAL_TOPICS_SHOWN ? (
                      <li>
                        <button
                          type="button"
                          onClick={() => toggleExpanded(key)}
                          className="text-xs font-medium text-fg-muted hover:text-fg hover:underline"
                        >
                          Daha az göster
                        </button>
                      </li>
                    ) : null}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export interface SourcesCardProps {
  sources: readonly SourceSummaryRow[];
}

/** Minutes and share per clock/source. */
export function SourcesCard({ sources }: SourcesCardProps) {
  return (
    <Card>
      <CardHeader icon={Layers} title="Kaynaklar" description="Sürelerin hangi saatlerden geldiği." />
      <CardBody className="space-y-3 border-t border-border pt-4">
        {sources.map((row) => {
          const pct = Math.round(row.share * 100);
          return (
            <div key={row.source} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="inline-flex min-w-0 items-center gap-2 text-fg">
                  <span
                    className="inline-block size-2.5 shrink-0 rounded-xs"
                    style={{ backgroundColor: SOURCE_COLOR[row.source] }}
                    aria-hidden
                  />
                  <span className="truncate">{row.label}</span>
                </span>
                <span className="shrink-0 text-xs tabular-nums">
                  <span className="font-semibold text-fg">{formatMinutes(row.minutes)}</span>
                  <span className="ml-2 text-fg-muted">%{pct}</span>
                  <span className="ml-2 text-fg-muted">· {row.sessions}</span>
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={`${row.label}: ${formatMinutes(row.minutes)} (%${pct})`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted"
              >
                <div
                  className="h-full rounded-full transition-[width] duration-300"
                  style={{ width: `${pct}%`, backgroundColor: SOURCE_COLOR[row.source] }}
                />
              </div>
            </div>
          );
        })}
      </CardBody>
    </Card>
  );
}

export interface DaysCardProps {
  items: readonly DailyPoint[];
  today: IsoDate;
  totalCount: number;
  hasMore: boolean;
  remaining: number;
  onShowMore: () => void;
}

/** Active days, newest first, with totals, session counts and per-source minutes. */
export function DaysCard({ items, today, totalCount, hasMore, remaining, onShowMore }: DaysCardProps) {
  return (
    <Card>
      <CardHeader
        icon={CalendarDays}
        title="Günler"
        description={`${totalCount} aktif gün, en yeniden eskiye.`}
      />
      {items.length === 0 ? (
        <p className="border-t border-border px-4 py-4 text-sm text-fg-muted">Bu aralıkta aktif gün yok.</p>
      ) : (
        <>
          <ul className="divide-y divide-border border-t border-border">
            {items.map((day) => {
              const relative = day.date === today || formatRelativeDay(day.date, today) === 'dün'
                ? formatRelativeDay(day.date, today)
                : null;
              const nonZeroSources = STUDY_SOURCES.filter((source) => day.bySource[source] > 0);
              return (
                <li key={day.date} className="space-y-1 px-4 py-3">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate font-medium text-fg">
                      {formatDayShort(day.date)}
                      {relative ? <span className="ml-2 text-xs font-normal text-fg-muted">({relative})</span> : null}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      <span className="font-semibold text-fg">{formatMinutes(day.total)}</span>
                      <span className="ml-2 text-xs text-fg-muted">· {day.sessions} oturum</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-fg-muted tabular-nums">
                    {nonZeroSources.map((source) => (
                      <span key={source} className="inline-flex items-center gap-2">
                        <span
                          className="inline-block size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: SOURCE_COLOR[source] }}
                          aria-hidden
                        />
                        {STUDY_SOURCE_LABEL[source]}: {formatMinutes(day.bySource[source])}
                      </span>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
          {hasMore ? (
            <div className="border-t border-border px-4 py-3">
              <Button variant="secondary" size="sm" fullWidth onClick={onShowMore}>
                Daha fazla ({remaining} gün kaldı)
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}
