// Proposal date rebasing & age formatting (Faz 2b · 6.2, Kilitli Karar #6).
//
// Proposals never expire. When a card proposed on `reportDate` is applied on a
// later day `today`, relative day offsets (dueInDays, daysAhead, daysAgo) are
// rebased so every item still aims at its original calendar date. Target dates
// that have already slipped into the past clamp to `today` with a clear warning;
// weekday-recurring operations preserve their exact weekday.
import type { CheckinProposal } from '../contracts/assistant.contract.ts';
import type { CheckinExtraction } from '../contracts/daily-checkin.contract.ts';
import type { IsoDate } from '../contracts/enums.contract.ts';
import { diffInDays } from './dates.ts';

export interface RebaseResult {
  changes: CheckinProposal;
  shiftedDays: number;
  clampedCount: number;
  warnings: string[];
}

/** Shifts a forward day offset by `shift` days while keeping target >= today (0). */
function shiftForward(offset: number, shift: number, onClamp: () => void): number {
  const next = offset - shift;
  if (next < 0) {
    onClamp();
    return 0;
  }
  return next;
}

/** Shifts a weekday-identifying offset while preserving `dayOfWeek(addDays(reportDate, offset))`. */
function shiftWeekday(offset: number, shift: number): number {
  let next = offset - shift;
  while (next < 0) next += 7;
  return next;
}

/** Shifts a backward `daysAgo` offset by `shift` days so the historical date stays identical. */
function shiftDaysAgo(daysAgo: number | null, shift: number): number {
  return Math.max(0, (daysAgo ?? 0) + shift);
}

function rebaseExtraction(
  extraction: CheckinExtraction,
  shift: number,
  onClamp: () => void,
): CheckinExtraction {
  return {
    ...extraction,
    taskOutcomes: extraction.taskOutcomes.map((item) => ({
      ...item,
      daysAgo: shiftDaysAgo(item.daysAgo, shift),
    })),
    bulkOutcomes: extraction.bulkOutcomes.map((item) => ({
      ...item,
      daysAgo: shiftDaysAgo(item.daysAgo, shift),
    })),
    topicStruggles: extraction.topicStruggles.map((item) => ({
      ...item,
      daysAgo: shiftDaysAgo(item.daysAgo, shift),
    })),
    timeLogs: extraction.timeLogs.map((item) => ({
      ...item,
      daysAgo: shiftDaysAgo(item.daysAgo, shift),
    })),
    extraWork: extraction.extraWork.map((item) => ({
      ...item,
      daysAgo: shiftDaysAgo(item.daysAgo, shift),
    })),
    plannedWork: extraction.plannedWork.map((item) => ({
      ...item,
      dueInDays: item.dueInDays === null ? null : shiftForward(item.dueInDays, shift, onClamp),
    })),
    studySteps: extraction.studySteps.map((item) => ({
      ...item,
      dueInDays: shiftForward(item.dueInDays, shift, onClamp),
    })),
    dayClearances: extraction.dayClearances.map((item) => ({
      ...item,
      daysAhead: item.everyWeek
        ? shiftWeekday(item.daysAhead, shift)
        : shiftForward(item.daysAhead, shift, onClamp),
      untilDaysAhead:
        item.untilDaysAhead === null ? null : shiftForward(item.untilDaysAhead, shift, onClamp),
      spreadFromDaysAhead:
        item.spreadFromDaysAhead === null ? null : shiftForward(item.spreadFromDaysAhead, shift, onClamp),
    })),
    reopenedWeekdays: extraction.reopenedWeekdays.map((item) => ({
      ...item,
      daysAhead: shiftWeekday(item.daysAhead, shift),
    })),
    capacityWaivers: extraction.capacityWaivers.map((item) => ({
      ...item,
      daysAhead: shiftForward(item.daysAhead, shift, onClamp),
      untilDaysAhead:
        item.untilDaysAhead === null ? null : shiftForward(item.untilDaysAhead, shift, onClamp),
    })),
    dayLoads: extraction.dayLoads.map((item) => ({
      ...item,
      daysAhead: shiftForward(item.daysAhead, shift, onClamp),
      untilDaysAhead:
        item.untilDaysAhead === null ? null : shiftForward(item.untilDaysAhead, shift, onClamp),
    })),
    courseHolds: extraction.courseHolds.map((item) => ({
      ...item,
      fromDaysAhead: shiftForward(item.fromDaysAhead, shift, onClamp),
      untilDaysAhead:
        item.untilDaysAhead === null ? null : shiftForward(item.untilDaysAhead, shift, onClamp),
    })),
    dayTargets: extraction.dayTargets.map((item) => ({
      ...item,
      daysAhead: shiftForward(item.daysAhead, shift, onClamp),
    })),
    taskReschedules: extraction.taskReschedules.map((item) => ({
      ...item,
      dueInDays: shiftForward(item.dueInDays, shift, onClamp),
    })),
    taskEdits: extraction.taskEdits.map((item) => ({
      ...item,
      startsInDays:
        item.startsInDays === null ? null : shiftForward(item.startsInDays, shift, onClamp),
      dayMinutes: item.dayMinutes.map((dm) => ({
        ...dm,
        daysAhead: shiftForward(dm.daysAhead, shift, onClamp),
      })),
    })),
    daySwaps: extraction.daySwaps.map((item) => ({
      ...item,
      firstDaysAhead: shiftForward(item.firstDaysAhead, shift, onClamp),
      secondDaysAhead: shiftForward(item.secondDaysAhead, shift, onClamp),
    })),
    syllabusOrders: extraction.syllabusOrders.map((item) => ({
      ...item,
      fromDaysAhead: shiftForward(item.fromDaysAhead, shift, onClamp),
      untilDaysAhead:
        item.untilDaysAhead === null ? null : shiftForward(item.untilDaysAhead, shift, onClamp),
    })),
    weekTidies: extraction.weekTidies.map((item) => ({
      ...item,
      fromDaysAhead: shiftForward(item.fromDaysAhead, shift, onClamp),
      untilDaysAhead:
        item.untilDaysAhead === null ? null : shiftForward(item.untilDaysAhead, shift, onClamp),
    })),
    examChanges: extraction.examChanges.map((item) => ({
      ...item,
      dateInDays:
        item.dateInDays === null ? null : shiftForward(item.dateInDays, shift, onClamp),
    })),
    reminders: extraction.reminders.map((item) => ({
      ...item,
      daysAhead: shiftForward(item.daysAhead, shift, onClamp),
    })),
    infoRequests: extraction.infoRequests.map((item) => ({
      ...item,
      daysAhead:
        item.daysAhead === null ? null : shiftForward(item.daysAhead, shift, onClamp),
    })),
  };
}

/**
 * Rebases every relative day offset inside `changes` from `reportDate` to `today`.
 * If `reportDate === today`, returns `changes` unchanged with no warnings.
 */
export function rebaseCheckinProposal(
  changes: CheckinProposal,
  reportDate: IsoDate,
  today: IsoDate,
): RebaseResult {
  const shift = diffInDays(reportDate, today);
  if (shift === 0) {
    return { changes, shiftedDays: 0, clampedCount: 0, warnings: [] };
  }

  let clampedCount = 0;
  const onClamp = () => {
    clampedCount++;
  };

  const rebased: CheckinProposal = {
    ...changes,
    taskReschedules: changes.taskReschedules.map((item) => ({
      ...item,
      dueInDays: shiftForward(item.dueInDays, shift, onClamp),
    })),
    addWork: changes.addWork.map((item) => ({
      ...item,
      dueInDays: shiftForward(item.dueInDays, shift, onClamp),
    })),
    dayClearances: changes.dayClearances.map((item) => ({
      ...item,
      daysAhead: item.everyWeek
        ? shiftWeekday(item.daysAhead, shift)
        : shiftForward(item.daysAhead, shift, onClamp),
      untilDaysAhead:
        item.untilDaysAhead === null ? null : shiftForward(item.untilDaysAhead, shift, onClamp),
      spreadFromDaysAhead:
        item.spreadFromDaysAhead === null ? null : shiftForward(item.spreadFromDaysAhead, shift, onClamp),
    })),
    dayLoads: changes.dayLoads.map((item) => ({
      ...item,
      daysAhead: shiftForward(item.daysAhead, shift, onClamp),
      untilDaysAhead:
        item.untilDaysAhead === null ? null : shiftForward(item.untilDaysAhead, shift, onClamp),
    })),
    capacityWaivers: changes.capacityWaivers.map((item) => ({
      ...item,
      daysAhead: shiftForward(item.daysAhead, shift, onClamp),
      untilDaysAhead:
        item.untilDaysAhead === null ? null : shiftForward(item.untilDaysAhead, shift, onClamp),
    })),
    courseHolds: changes.courseHolds.map((item) => ({
      ...item,
      fromDaysAhead: shiftForward(item.fromDaysAhead, shift, onClamp),
      untilDaysAhead:
        item.untilDaysAhead === null ? null : shiftForward(item.untilDaysAhead, shift, onClamp),
    })),
    ...(changes.stepMoves
      ? {
          stepMoves: changes.stepMoves.map((item) => ({
            ...item,
            dueInDays: shiftForward(item.dueInDays, shift, onClamp),
          })),
        }
      : {}),
    ...(changes.customWork
      ? {
          customWork: changes.customWork.map((item) => ({
            ...item,
            dueInDays: shiftForward(item.dueInDays, shift, onClamp),
          })),
        }
      : {}),
    ...(changes.outcomes
      ? {
          outcomes: changes.outcomes.map((item) => ({
            ...item,
            daysAgo: shiftDaysAgo(item.daysAgo, shift),
          })),
        }
      : {}),
    ...(changes.extraction
      ? { extraction: rebaseExtraction(changes.extraction, shift, onClamp) }
      : {}),
  };

  const warnings: string[] = [];
  if (shift > 0) {
    warnings.push(
      clampedCount > 0
        ? `Öneri ${shift} gün önce (${reportDate}) hazırlanmıştı; geçmişte kalan ${clampedCount} tarih bugüne (${today}) çekildi.`
        : `Öneri ${shift} gün önce (${reportDate}) hazırlanmıştı; hedefler özgün takvim günlerine göre bugüne uyarlandı.`,
    );
  }

  return { changes: rebased, shiftedDays: shift, clampedCount, warnings };
}

/** Age in whole hours (non-negative, rounded to 1 decimal). */
export function proposalAgeHours(createdAt: string, nowMs: number = Date.now()): number {
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.round(((nowMs - ts) / 3_600_000) * 10) / 10);
}

/** Turkish human-readable age label for pending cards ("az önce önerildi", "3 gün önce önerildi"). */
export function formatProposalAge(createdAt: string | null | undefined, nowMs: number = Date.now()): string {
  if (!createdAt) return 'Öneri bekliyor';
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts)) return 'Öneri bekliyor';
  const minutes = Math.max(0, Math.floor((nowMs - ts) / 60_000));
  if (minutes < 2) return 'Az önce önerildi';
  if (minutes < 60) return `${minutes} dk önce önerildi`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} saat önce önerildi`;
  const days = Math.floor(hours / 24);
  return `${days} gün önce önerildi`;
}
