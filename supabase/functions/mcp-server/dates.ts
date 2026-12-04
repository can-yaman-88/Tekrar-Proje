// Date input rules (K11) and local-day timezone math for MCP tools.
// Accepts either a relative offset (daysAhead) or an ISO calendar date
// ("YYYY-MM-DD"), never both at once (AMBIGUOUS_DATE).
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { addDays, DEFAULT_TIMEZONE, diffInDays, localDayBoundsUtc, studyLogStartedAt } from '../_shared/domain/dates.ts';
import { McpToolError } from './errors.ts';

export { DEFAULT_TIMEZONE, localDayBoundsUtc, studyLogStartedAt };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True when value is a real YYYY-MM-DD calendar date (rejects e.g. 2026-02-30). */
export function isValidIsoDate(value: string): value is IsoDate {
  if (!ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

export interface DateRangeOptions {
  minDays?: number;
  maxDays?: number;
  field?: string;
}

function checkBounds(offset: number, resolved: IsoDate, options?: DateRangeOptions): void {
  if (options?.minDays !== undefined && offset < options.minDays) {
    throw new McpToolError(
      'INVALID_PARAMS',
      `${options.field ?? 'Tarih'} çok geçmiş (${resolved}); izin verilen en küçük gün farkı ${options.minDays}.`,
      { details: { field: options.field, resolved, offset, minDays: options.minDays } },
    );
  }
  if (options?.maxDays !== undefined && offset > options.maxDays) {
    throw new McpToolError(
      'INVALID_PARAMS',
      `${options.field ?? 'Tarih'} çok ileride (${resolved}); izin verilen en büyük gün farkı ${options.maxDays}.`,
      { details: { field: options.field, resolved, offset, maxDays: options.maxDays } },
    );
  }
}

/**
 * Resolves a paired `{ date?, daysAhead? }` parameter (K11).
 * Providing both throws `AMBIGUOUS_DATE`; providing neither returns `null`.
 */
export function resolveDateChoice(
  input: { date?: string | null; daysAhead?: number | null },
  today: IsoDate,
  options?: DateRangeOptions,
): IsoDate | null {
  const hasDate = input.date !== undefined && input.date !== null && input.date !== '';
  const hasDays = input.daysAhead !== undefined && input.daysAhead !== null;
  if (hasDate && hasDays) {
    throw new McpToolError(
      'AMBIGUOUS_DATE',
      'Hem tarih (YYYY-MM-DD) hem gün farkı (daysAhead) birlikte verilemez; yalnızca birini gönder.',
      { details: { field: options?.field, date: input.date, daysAhead: input.daysAhead } },
    );
  }
  if (hasDate) {
    const raw = input.date!.trim();
    if (!isValidIsoDate(raw)) {
      throw new McpToolError(
        'INVALID_PARAMS',
        `Geçersiz tarih: "${raw}". Gerçek bir YYYY-MM-DD takvim tarihi olmalı.`,
        { details: { field: options?.field, value: raw } },
      );
    }
    checkBounds(diffInDays(today, raw), raw, options);
    return raw;
  }
  if (hasDays) {
    const days = input.daysAhead!;
    if (!Number.isInteger(days)) {
      throw new McpToolError(
        'INVALID_PARAMS',
        `Gün farkı (daysAhead) tam sayı olmalı: ${days}.`,
        { details: { field: options?.field, value: days } },
      );
    }
    const resolved = addDays(today, days);
    checkBounds(days, resolved, options);
    return resolved;
  }
  return null;
}

/** Resolves a paired `{ date?, daysAhead? }` into an integer day offset from `today`. */
export function resolveDueInDays(
  input: { date?: string | null; daysAhead?: number | null },
  today: IsoDate,
  options?: DateRangeOptions,
): number | null {
  const resolved = resolveDateChoice(input, today, options);
  return resolved === null ? null : diffInDays(today, resolved);
}

/**
 * Resolves a single `day?: number | string` argument (K11).
 * Omitted / null defaults to `today`.
 */
export function resolveDayParam(
  value: number | string | null | undefined,
  today: IsoDate,
  options?: DateRangeOptions,
): IsoDate {
  if (value === undefined || value === null || value === '') return today;
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw new McpToolError('INVALID_PARAMS', `Gün farkı tam sayı olmalı: ${value}.`, {
        details: { field: options?.field, value },
      });
    }
    const resolved = addDays(today, value);
    checkBounds(value, resolved, options);
    return resolved;
  }
  const raw = value.trim();
  if (!isValidIsoDate(raw)) {
    throw new McpToolError(
      'INVALID_PARAMS',
      `Geçersiz tarih: "${raw}". Gerçek bir YYYY-MM-DD takvim tarihi olmalı.`,
      { details: { field: options?.field, value: raw } },
    );
  }
  checkBounds(diffInDays(today, raw), raw, options);
  return raw;
}
