import type { IsoDate } from '@contracts/enums.contract';
import {
  ERROR_GROUP_STATUS_LABEL,
  groupOrigin,
  groupPlace,
  groupStatus,
  reportFacts,
  stackOf,
  trendLabel,
  type ErrorDigest,
  type ErrorGroupStatus,
} from '@entities/error-report';
import { formatRelativeDay, formatShortDate, localDateOf, useToday } from '@shared/lib/date';
import { useMemo } from 'react';

export type DigestPeriod = '7' | '30' | 'weeks';

export const PERIOD_OPTIONS: readonly { value: DigestPeriod; label: string }[] = [
  { value: '7', label: 'Son 7 gün' },
  { value: '30', label: 'Son 30 gün' },
  { value: 'weeks', label: 'Geçmiş haftalar' },
];

export interface DigestTile {
  key: string;
  value: number;
  label: string;
  tone: 'default' | 'danger' | 'warning';
}

export interface GroupRow {
  fingerprint: string;
  place: string;
  origin: string;
  message: string;
  countLabel: string;
  seenLabel: string;
  status: ErrorGroupStatus;
  statusLabel: string;
  isResolved: boolean;
}

export interface ReportRow {
  id: string;
  timeLabel: string;
  message: string;
  facts: string[];
  stack: string | null;
  reporter: string | null;
}

const timeOf = (timestamp: string): string =>
  new Date(timestamp).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

export function tilesOf(digest: ErrorDigest): DigestTile[] {
  return [
    { key: 'total', value: digest.total, label: 'hata', tone: 'default' },
    { key: 'groups', value: digest.groups, label: 'grup', tone: 'default' },
    { key: 'users', value: digest.affectedUsers, label: 'öğrenci', tone: 'default' },
    { key: 'new', value: digest.newGroups, label: 'yeni grup', tone: digest.newGroups > 0 ? 'warning' : 'default' },
    {
      key: 'back',
      value: digest.regressions,
      label: 'geri dönen',
      tone: digest.regressions > 0 ? 'danger' : 'default',
    },
  ];
}

export interface DigestView {
  tiles: DigestTile[];
  /** Against the period before: "önceki döneme göre 4 fazla". */
  trend: string;
  /** "Uygulama 12 · Sunucu 3" */
  sourceLine: string;
  /** Which builds the reports came from; null when none said. */
  versionsLine: string | null;
  groups: GroupRow[];
  moreGroups: number;
}

/** A digest ready to draw: tiles, group rows, and how many groups did not fit in the top ten. */
export function useDigestView(digest: ErrorDigest | null): DigestView | null {
  const today = useToday();
  return useMemo(() => {
    if (!digest) return null;
    const versions = digest.versions
      .map((v) => `${[v.platform, v.version].filter(Boolean).join(' ') || 'bilinmiyor'}: ${v.count}`)
      .join(' · ');
    return {
      tiles: tilesOf(digest),
      trend: trendLabel(digest.total, digest.previousTotal),
      sourceLine: `Uygulama ${digest.bySource.app} · Sunucu ${digest.bySource.edge}`,
      versionsLine: versions || null,
      groups: digest.top.map(
        (g): GroupRow => ({
          fingerprint: g.fingerprint,
          place: groupPlace(g),
          origin: groupOrigin(g),
          message: g.message,
          countLabel: `${g.count} kez${g.users > 0 ? ` · ${g.users} öğrenci` : ''}`,
          seenLabel: `ilk ${formatShortDate(localDateOf(g.firstSeen))} · son ${formatRelativeDay(localDateOf(g.lastSeen), today)}`,
          status: groupStatus(g),
          statusLabel: ERROR_GROUP_STATUS_LABEL[groupStatus(g)],
          isResolved: g.resolvedAt !== null && !g.isRegression,
        }),
      ),
      moreGroups: Math.max(0, digest.groups - digest.top.length),
    };
  }, [digest, today]);
}

export interface WeekOption {
  weekStart: IsoDate;
  label: string;
  total: number;
  isSelected: boolean;
}

export { groupOrigin, groupPlace, groupStatus, reportFacts, stackOf, timeOf };
