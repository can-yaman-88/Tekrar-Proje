import type { CheckinChange } from '@contracts/daily-checkin.contract';

/**
 * A report's files, kept where they belong, are told one line each:
 * `"odev4.pdf" "Ödev 4" görevine eklendi.` Those lines read apart from the
 * plan's own changes on the result screen.
 */
const FILE_LINE = /^"[^"]+" .+ (görevine|konusuna) eklendi\.$/;

export interface ResultLines {
  done: CheckinChange[];
  files: CheckinChange[];
  warnings: CheckinChange[];
}

export function splitChanges(changes: readonly CheckinChange[]): ResultLines {
  const result: ResultLines = { done: [], files: [], warnings: [] };
  for (const change of changes) {
    if (change.kind === 'warning') result.warnings.push(change);
    else if (change.kind === 'added' && FILE_LINE.test(change.text)) result.files.push(change);
    else result.done.push(change);
  }
  return result;
}
