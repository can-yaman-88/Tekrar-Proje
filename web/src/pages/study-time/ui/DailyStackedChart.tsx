import { STUDY_SOURCE_LABEL, type StudySource } from '@entities/study-time';
import { APP_LOCALE, formatDayShort, formatLongDate, formatMinutes, formatShortDate } from '@shared/lib/date';
import { Card, CardBody, CardHeader } from '@shared/ui';
import { BarChart3 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { STUDY_SOURCES, type DailyPoint, type DailySeries, type StudyRange } from '../model/stats';
import { SOURCE_COLOR } from './sourcePalette';

const VIEW_W = 720;
const VIEW_H = 196;
const PAD_LEFT = 46;
const PAD_RIGHT = 12;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;
const PLOT_W = VIEW_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = VIEW_H - PAD_TOP - PAD_BOTTOM;

/** Round Y-axis ceiling to a clean 30 / 60 / 120-minute step. */
function axisMax(max: number): number {
  const step = max <= 120 ? 30 : max <= 360 ? 60 : 120;
  return Math.max(step, Math.ceil(max / step) * step);
}

function tickLabel(minutes: number): string {
  if (minutes === 0) return '0';
  return minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} sa` : `${minutes} dk`;
}

/** Pick evenly spaced X-axis indices so labels stay readable across 7..400 days. */
function pickLabelIndices(count: number): number[] {
  if (count <= 0) return [];
  if (count <= 7) return Array.from({ length: count }, (_, index) => index);
  const target = 6;
  const step = Math.max(1, Math.ceil((count - 1) / (target - 1)));
  const indices: number[] = [];
  for (let index = 0; index < count; index += step) indices.push(index);
  const last = count - 1;
  const prev = indices.at(-1);
  if (prev !== undefined && prev !== last) {
    if (last - prev >= Math.ceil(step * 0.55)) indices.push(last);
    else indices[indices.length - 1] = last;
  }
  return indices;
}

function xAxisLabel(date: string, range: StudyRange): string {
  if (range === '7d') return formatDayShort(date);
  if (range === 'all') {
    return new Date(`${date}T12:00:00`).toLocaleDateString(APP_LOCALE, { month: 'short', year: '2-digit' });
  }
  return formatShortDate(date);
}

function tooltipText(point: DailyPoint): string {
  const heading = formatLongDate(point.date);
  if (point.total === 0) return `${heading}: 0 dk`;
  const parts = STUDY_SOURCES.filter((source) => point.bySource[source] > 0).map(
    (source) => `${STUDY_SOURCE_LABEL[source]} ${formatMinutes(point.bySource[source])}`,
  );
  return `${heading}: ${formatMinutes(point.total)}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`;
}

export interface DailyStackedChartProps {
  series: DailySeries;
  range: StudyRange;
}

/**
 * One stacked bar per calendar day in the selected range (zero days included),
 * coloured by source with a dashed daily-average reference line.
 */
export function DailyStackedChart({ series, range }: DailyStackedChartProps) {
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const count = series.days.length;
  const yMax = axisMax(series.maxDayMinutes);
  const ticks = [0, yMax / 2, yMax];
  const slotW = count > 0 ? PLOT_W / count : PLOT_W;
  const barW =
    count <= 10
      ? Math.min(34, slotW * 0.54)
      : count <= 35
        ? Math.max(4, slotW * 0.68)
        : count <= 100
          ? Math.max(2, slotW * 0.74)
          : Math.max(1, slotW * 0.86);

  const labelIndices = useMemo(() => pickLabelIndices(count), [count]);

  const peakDay = useMemo(
    () =>
      series.days.reduce<DailyPoint | null>(
        (best, day) => (day.total > (best?.total ?? 0) ? day : best),
        null,
      ),
    [series.days],
  );

  const hoveredPoint = useMemo(
    () => (hoveredDate ? series.days.find((day) => day.date === hoveredDate) ?? null : null),
    [hoveredDate, series.days],
  );

  const ariaSummary =
    `Son ${count} günlük çalışma grafiği: toplam ${formatMinutes(series.totalMinutes)}, ` +
    `günlük ortalama ${formatMinutes(series.dailyAverage)}` +
    (peakDay && peakDay.total > 0 ? `, en yüksek gün ${formatLongDate(peakDay.date)} (${formatMinutes(peakDay.total)}).` : '.');

  const avgY = PAD_TOP + PLOT_H - (series.dailyAverage / yMax) * PLOT_H;

  return (
    <Card>
      <CardHeader
        icon={BarChart3}
        title="Günlük grafik"
        description={
          hoveredPoint ? (
            <span className="text-fg tabular-nums">{tooltipText(hoveredPoint)}</span>
          ) : (
            <span className="tabular-nums">
              Toplam {formatMinutes(series.totalMinutes)} · günlük ortalama {formatMinutes(series.dailyAverage)}
              {peakDay && peakDay.total > 0 ? ` · en yüksek ${formatShortDate(peakDay.date)} (${formatMinutes(peakDay.total)})` : ''}
            </span>
          )
        }
      />
      <CardBody className="space-y-3">
        <div className="w-full overflow-hidden">
          <svg
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            role="img"
            aria-label={ariaSummary}
            className="block h-auto w-full select-none"
            onMouseLeave={() => setHoveredDate(null)}
          >
            {/* Horizontal gridlines and Y-axis tick labels */}
            {ticks.map((tick) => {
              const y = PAD_TOP + PLOT_H - (tick / yMax) * PLOT_H;
              return (
                <g key={tick}>
                  <line
                    x1={PAD_LEFT}
                    x2={VIEW_W - PAD_RIGHT}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeWidth={1}
                  />
                  <text
                    x={PAD_LEFT - 8}
                    y={y + 4}
                    textAnchor="end"
                    fill="var(--fg-subtle)"
                    fontSize={11}
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {tickLabel(tick)}
                  </text>
                </g>
              );
            })}

            {/* Stacked bars, one per calendar day */}
            {series.days.map((point, index) => {
              const slotX = PAD_LEFT + index * slotW;
              const barX = slotX + (slotW - barW) / 2;
              const isHovered = hoveredDate === point.date;

              const segments: { source: StudySource; y: number; height: number }[] = [];
              if (point.total > 0) {
                const totalH = Math.max(2, (point.total / yMax) * PLOT_H);
                const activeSources = STUDY_SOURCES.filter((source) => point.bySource[source] > 0);
                let bottomY = PAD_TOP + PLOT_H;
                let remainingH = totalH;
                activeSources.forEach((source, segIndex) => {
                  const isTop = segIndex === activeSources.length - 1;
                  const segH = isTop ? remainingH : (point.bySource[source] / point.total) * totalH;
                  const y = bottomY - segH;
                  segments.push({ source, y, height: Math.max(0.5, segH) });
                  bottomY = y;
                  remainingH -= segH;
                });
              }

              return (
                <g
                  key={point.date}
                  onMouseEnter={() => setHoveredDate(point.date)}
                >
                  <title>{tooltipText(point)}</title>
                  {isHovered ? (
                    <rect
                      x={slotX}
                      y={PAD_TOP}
                      width={slotW}
                      height={PLOT_H}
                      fill="var(--surface-hover)"
                      opacity={0.75}
                    />
                  ) : null}
                  <rect x={slotX} y={PAD_TOP} width={slotW} height={PLOT_H} fill="transparent" />
                  {segments.map((segment) => (
                    <rect
                      key={segment.source}
                      x={barX}
                      y={segment.y}
                      width={barW}
                      height={segment.height}
                      rx={barW >= 6 ? 1.5 : 0}
                      fill={SOURCE_COLOR[segment.source]}
                      opacity={hoveredDate === null || isHovered ? 1 : 0.72}
                    />
                  ))}
                </g>
              );
            })}

            {/* Dashed range daily-average line */}
            {series.dailyAverage > 0 ? (
              <g pointerEvents="none">
                <line
                  x1={PAD_LEFT}
                  x2={VIEW_W - PAD_RIGHT}
                  y1={avgY}
                  y2={avgY}
                  stroke="var(--fg-muted)"
                  strokeWidth={1.25}
                  strokeDasharray="5 4"
                />
              </g>
            ) : null}

            {/* Thinned X-axis labels */}
            {labelIndices.map((index) => {
              const point = series.days[index];
              if (!point) return null;
              const cx = PAD_LEFT + index * slotW + slotW / 2;
              const textAnchor =
                count > 7 && index === 0
                  ? 'start'
                  : count > 7 && index === count - 1
                    ? 'end'
                    : 'middle';
              const x = textAnchor === 'start' ? PAD_LEFT : textAnchor === 'end' ? VIEW_W - PAD_RIGHT : cx;
              const label = xAxisLabel(point.date, range);
              return (
                <text
                  key={point.date}
                  x={x}
                  y={VIEW_H - 8}
                  textAnchor={textAnchor}
                  fill="var(--fg-subtle)"
                  fontSize={11}
                >
                  {label}
                </text>
              );
            })}
          </svg>
        </div>

        {/* Source and average-line legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border pt-3 text-xs text-fg-muted">
          {STUDY_SOURCES.map((source) => (
            <span key={source} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-2.5 shrink-0 rounded-xs"
                style={{ backgroundColor: SOURCE_COLOR[source] }}
                aria-hidden
              />
              {STUDY_SOURCE_LABEL[source]}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <span className="inline-block w-4 border-t border-dashed border-fg-muted" aria-hidden />
            Günlük ort. ({formatMinutes(series.dailyAverage)})
          </span>
        </div>
      </CardBody>
    </Card>
  );
}
