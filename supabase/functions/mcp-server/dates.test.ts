import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';
import {
  DEFAULT_TIMEZONE,
  isValidIsoDate,
  localDayBoundsUtc,
  resolveDateChoice,
  resolveDayParam,
  resolveDueInDays,
  studyLogStartedAt,
} from './dates.ts';
import { McpToolError } from './errors.ts';

const TODAY = '2026-12-04';

Deno.test('isValidIsoDate validates real calendar dates and rejects overflow dates', () => {
  assertEquals(isValidIsoDate('2026-12-04'), true);
  assertEquals(isValidIsoDate('2024-02-29'), true);
  assertEquals(isValidIsoDate('2026-02-29'), false);
  assertEquals(isValidIsoDate('2026-02-30'), false);
  assertEquals(isValidIsoDate('2026-13-01'), false);
  assertEquals(isValidIsoDate('2026-1-4'), false);
});

Deno.test('resolveDateChoice & resolveDueInDays enforce K11 mutually exclusive date / daysAhead', () => {
  assertEquals(resolveDateChoice({ daysAhead: 2 }, TODAY), '2026-12-06');
  assertEquals(resolveDateChoice({ date: '2026-12-08' }, TODAY), '2026-12-08');
  assertEquals(resolveDateChoice({}, TODAY), null);
  assertEquals(resolveDueInDays({ date: '2026-12-09' }, TODAY), 5);
  assertEquals(resolveDueInDays({ daysAhead: -1 }, TODAY), -1);

  const err = assertThrows(
    () => resolveDateChoice({ date: '2026-12-06', daysAhead: 2 }, TODAY, { field: 'due' }),
    McpToolError,
  );
  assertEquals(err.code, 'AMBIGUOUS_DATE');

  const badDate = assertThrows(() => resolveDateChoice({ date: '2026-02-30' }, TODAY), McpToolError);
  assertEquals(badDate.code, 'INVALID_PARAMS');

  const outOfRange = assertThrows(
    () => resolveDateChoice({ daysAhead: 5 }, TODAY, { maxDays: 0, field: 'day' }),
    McpToolError,
  );
  assertEquals(outOfRange.code, 'INVALID_PARAMS');
});

Deno.test('resolveDayParam accepts offset, ISO string, or defaults to today', () => {
  assertEquals(resolveDayParam(undefined, TODAY), TODAY);
  assertEquals(resolveDayParam(0, TODAY), TODAY);
  assertEquals(resolveDayParam(-2, TODAY), '2026-12-02');
  assertEquals(resolveDayParam('2026-12-01', TODAY), '2026-12-01');
  const futureErr = assertThrows(() => resolveDayParam('2026-12-10', TODAY, { maxDays: 0 }), McpToolError);
  assertEquals(futureErr.code, 'INVALID_PARAMS');
});

Deno.test('localDayBoundsUtc computes exact Europe/Istanbul UTC bounds', () => {
  assertEquals(DEFAULT_TIMEZONE, 'Europe/Istanbul');
  const bounds = localDayBoundsUtc('2026-12-04', 'Europe/Istanbul');
  assertEquals(bounds.startUtc, '2026-12-03T21:00:00.000Z');
  assertEquals(bounds.endUtc, '2026-12-04T21:00:00.000Z');
});

Deno.test('studyLogStartedAt picks valid timestamps for today, past days, and refuses future days', () => {
  const nowMs = Date.parse('2026-12-04T15:00:00.000Z');
  assertEquals(studyLogStartedAt('2026-12-04', TODAY, 45, 'Europe/Istanbul', nowMs), '2026-12-04T14:15:00.000Z');
  const yesterday = studyLogStartedAt('2026-12-03', TODAY, 30, 'Europe/Istanbul', nowMs);
  assert(yesterday !== null);
  assertEquals(yesterday, '2026-12-03T09:00:00.000Z');
  assertEquals(studyLogStartedAt('2026-12-05', TODAY, 30, 'Europe/Istanbul', nowMs), null);
});
