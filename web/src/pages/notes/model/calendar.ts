import type { IsoDate } from '@contracts/enums.contract';

const pad = (value: number) => String(value).padStart(2, '0');

/** The month's days in weeks, Monday first, with the days of the months around it to fill the rows. */
export function monthGrid(month: string): IsoDate[] {
  const [year, monthIndex] = month.split('-').map(Number) as [number, number];
  const first = new Date(year, monthIndex - 1, 1);
  const shift = (first.getDay() + 6) % 7;
  const start = new Date(year, monthIndex - 1, 1 - shift);
  const last = new Date(year, monthIndex, 0);
  const cells = Math.ceil((shift + last.getDate()) / 7) * 7;
  return Array.from({ length: cells }, (_, index) => {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  });
}

export function shiftMonth(month: string, by: number): string {
  const [year, monthIndex] = month.split('-').map(Number) as [number, number];
  const day = new Date(year, monthIndex - 1 + by, 1);
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}`;
}
