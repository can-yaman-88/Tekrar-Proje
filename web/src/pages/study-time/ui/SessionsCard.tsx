import { NO_COURSE_LABEL, NO_TOPIC_LABEL, STUDY_SOURCE_LABEL, type StudyEntry, type StudySource } from '@entities/study-time';
import { coursePath, taskPath, topicPath } from '@shared/config';
import { formatMinutes, formatShortDate, localDateOf } from '@shared/lib/date';
import { Badge, Button, Card, CardHeader, ToggleChip } from '@shared/ui';
import { Download, List } from 'lucide-react';
import { Link } from 'react-router';
import { formatTimeRange } from '../model/stats';
import type { CourseFilterOption } from '../model/useStudyTimePage';
import { SOURCE_COLOR } from './sourcePalette';

export interface SessionsCardProps {
  items: readonly StudyEntry[];
  totalCount: number;
  allRangeCount: number;
  hasMore: boolean;
  remaining: number;
  onShowMore: () => void;
  sourceFilter: StudySource | null;
  onSourceFilter: (source: StudySource | null) => void;
  sourceCounts: Readonly<Record<StudySource, number>>;
  sources: readonly StudySource[];
  courseFilter: string;
  onCourseFilter: (courseId: string) => void;
  courseOptions: readonly CourseFilterOption[];
  onClearFilters: () => void;
  onExportCsv: () => void;
}

/** Read-only paginated list of every study stretch, with source/course filters and CSV export. */
export function SessionsCard({
  items,
  totalCount,
  allRangeCount,
  hasMore,
  remaining,
  onShowMore,
  sourceFilter,
  onSourceFilter,
  sourceCounts,
  sources,
  courseFilter,
  onCourseFilter,
  courseOptions,
  onClearFilters,
  onExportCsv,
}: SessionsCardProps) {
  const isFiltered = sourceFilter !== null || courseFilter !== '';

  return (
    <Card>
      <CardHeader
        icon={List}
        title="Oturumlar"
        description={
          isFiltered ? `${totalCount} / ${allRangeCount} oturum gösteriliyor.` : `Toplam ${totalCount} oturum, en yeniden eskiye.`
        }
        actions={
          <Button size="sm" variant="secondary" icon={Download} disabled={totalCount === 0} onClick={onExportCsv}>
            CSV indir
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
        <ToggleChip
          selected={sourceFilter === null}
          count={allRangeCount}
          onClick={() => onSourceFilter(null)}
        >
          Tümü
        </ToggleChip>
        {sources.map((source) => (
          <ToggleChip
            key={source}
            selected={sourceFilter === source}
            count={sourceCounts[source]}
            onClick={() => onSourceFilter(sourceFilter === source ? null : source)}
          >
            {STUDY_SOURCE_LABEL[source]}
          </ToggleChip>
        ))}

        <select
          aria-label="Ders filtresi"
          value={courseFilter}
          onChange={(event) => onCourseFilter(event.target.value)}
          className="h-8 max-w-full rounded-lg border border-border bg-surface px-2.5 text-[13px] text-fg shadow-soft transition-colors hover:border-border-strong focus-visible:border-primary focus-visible:outline-none sm:ml-auto"
        >
          <option value="">Tüm dersler</option>
          {courseOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-6 text-sm text-fg-muted">
          <span>Seçili filtrelere uyan oturum bulunamadı.</span>
          {isFiltered ? (
            <Button size="sm" variant="ghost" onClick={onClearFilters}>
              Filtreleri temizle
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border border-t border-border">
            {items.map((entry) => {
              const dateLabel = formatShortDate(localDateOf(entry.startedAt));
              const timeRange = formatTimeRange(entry.startedAt, entry.endedAt);
              return (
                <li
                  key={entry.id}
                  className="flex flex-col gap-1.5 px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-medium text-fg tabular-nums">
                        {dateLabel}
                        {timeRange ? ` · ${timeRange}` : ''}
                      </span>
                      <Badge tone="neutral">
                        <span
                          className="inline-block size-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: SOURCE_COLOR[entry.source] }}
                          aria-hidden
                        />
                        {STUDY_SOURCE_LABEL[entry.source]}
                      </Badge>
                    </div>

                    <p className="min-w-0 text-sm break-words text-fg">
                      {entry.courseId === null ? (
                        <span className="text-fg-muted">{NO_COURSE_LABEL}</span>
                      ) : (
                        <>
                          <Link
                            to={coursePath(entry.courseId)}
                            className="font-medium text-fg hover:text-primary hover:underline"
                          >
                            {entry.courseLabel ?? NO_COURSE_LABEL}
                          </Link>
                          <span className="mx-1.5 text-fg-subtle" aria-hidden>
                            ›
                          </span>
                          {entry.topicId !== null ? (
                            <Link
                              to={topicPath(entry.topicId)}
                              className="text-fg-muted hover:text-primary hover:underline"
                            >
                              {entry.topicTitle ?? NO_TOPIC_LABEL}
                            </Link>
                          ) : (
                            <span className="text-fg-subtle">{NO_TOPIC_LABEL}</span>
                          )}
                          {entry.taskTitle ? (
                            <>
                              <span className="mx-1.5 text-fg-subtle" aria-hidden>
                                ›
                              </span>
                              {entry.taskId !== null ? (
                                <Link
                                  to={taskPath(entry.taskId)}
                                  className="text-fg-muted hover:text-primary hover:underline"
                                >
                                  {entry.taskTitle}
                                </Link>
                              ) : (
                                <span className="text-fg-muted">{entry.taskTitle}</span>
                              )}
                            </>
                          ) : null}
                        </>
                      )}
                    </p>
                  </div>

                  <span className="shrink-0 text-sm font-semibold text-fg tabular-nums sm:text-right">
                    {formatMinutes(entry.minutes)}
                  </span>
                </li>
              );
            })}
          </ul>

          {hasMore ? (
            <div className="border-t border-border px-5 py-3">
              <Button variant="secondary" size="sm" fullWidth onClick={onShowMore}>
                Daha fazla göster ({remaining} oturum kaldı)
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}
