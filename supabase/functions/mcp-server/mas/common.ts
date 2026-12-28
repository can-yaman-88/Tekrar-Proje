// What the MAS tools share: the client they read through, the plan of a call
// (no study snapshot is loaded for them), and how a day is named.
import { z } from 'zod';
import type { IsoDate } from '../../_shared/contracts/enums.contract.ts';
import { APP_NAME } from '../../_shared/domain/app-name.ts';
import { addDays } from '../../_shared/domain/dates.ts';
import type { CallPlan, CallScope } from '../run.ts';
import { basePlan } from '../tool-def.ts';
import { KIND_WORD, MAS_PREFIX, type MasKind } from './codes.ts';
import { MasData } from './store.ts';

export const dataOf = (scope: CallScope): MasData => new MasData(scope.ctx.user, scope.ctx.userId);

/** A MAS call: shown in Tekrar when it changes something, never with the study snapshot loaded. */
export const masPlan = (shows: string | null, label: string): CallPlan => ({ ...basePlan(shows, label), light: true });

/** The open Tekrar tab reads its MAS screens again. */
export const touched = (scope: CallScope): void => {
  scope.ctx.invalidate.add('mas');
};

export const code = (kind: MasKind) =>
  z.string().min(10).max(12).describe(`The ${KIND_WORD[kind]}'s code (${MAS_PREFIX[kind]}…), copied from a MAS tool's result.`);

export const codes = (kind: MasKind, max = 50) => z.array(code(kind)).min(1).max(max);

export const IsoDateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const dateField = IsoDateField.describe('A day as YYYY-MM-DD.').optional();
export const daysAheadField = z.number().int().min(-60).max(400).describe(`Or the day as daysAhead: 0 today, 1 tomorrow (${APP_NAME} counts it).`).optional();
export const timeField = z
  .string()
  .regex(/^(([01]?\d|2[0-3])[:.][0-5]\d|none)$/)
  .describe('A time of day "HH:MM" (24 h), or "none" to take the time away.');

/** The day a call names: its date, or today plus daysAhead; null when it names none. */
export function dayFrom(today: IsoDate, input: { date?: string | undefined; daysAhead?: number | undefined }): IsoDate | null {
  if (input.date) return input.date;
  if (input.daysAhead !== undefined) return addDays(today, input.daysAhead);
  return null;
}

/** "Bilinmiyor" lines for codes of one kind, gathered while a call runs. */
export class Misses {
  private readonly lines: string[] = [];
  add(kind: MasKind, value: string): void {
    this.lines.push(`${value}: böyle bir ${KIND_WORD[kind]} bulunamadı (kodu bir MAS aracının sonucundan kopyala).`);
  }
  note(line: string): void {
    this.lines.push(line);
  }
  get all(): string[] {
    return this.lines;
  }
}
