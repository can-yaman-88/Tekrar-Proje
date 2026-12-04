// Daily note template, section editing, and plan-sync checking.
//
// Shared between the web Notes hub (`@domain/daily-note`) and the MCP
// `daily_note` tool so both produce the exact same template and section layout.
import type { IsoDate, TaskStatus } from '../contracts/enums.contract.ts';

export interface DailyNotePlanWarning {
  task: string;
  noteDate: IsoDate;
  taskDay: IsoDate | null;
  status: 'moved' | 'done' | 'removed';
}

export interface DailyNoteTaskSnapshot {
  id: string;
  dueDate: IsoDate;
  status: TaskStatus;
}

export type DailyNoteTaskRef =
  | { kind: 'handle'; handle: string }
  | { kind: 'uuid'; taskId: string };

const lines = (...rows: string[]): string => rows.join('\n');

/** The day's note as it starts: what was done, learnt, where it got stuck, and tomorrow's list. */
export function dailyNoteBody(): string {
  return lines(
    '## Bugün ne yaptım?',
    '',
    '- ',
    '',
    '## Öğrendiklerim',
    '',
    '## Takıldığım yerler',
    '',
    '- ',
    '',
    '## Yarın için',
    '',
    '- [ ] ',
  );
}

/** Case- and Turkish-letter-insensitive heading normalization for section matching. */
function foldHeading(value: string): string {
  return value
    .replaceAll('İ', 'i')
    .replaceAll('I', 'ı')
    .toLowerCase()
    .replace(/[?.!:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Replaces the body under `## <heading>` while leaving every other section
 * untouched. When the heading is absent:
 * - `"Plan"` is prepended to the top of the note;
 * - any other heading is appended to the bottom.
 */
export function setMarkdownSection(body: string, heading: string, sectionMarkdown: string): string {
  const cleanHeading = heading.replace(/^#+\s*/, '').trim();
  if (!cleanHeading) return body;

  const targetKey = foldHeading(cleanHeading);
  const content = sectionMarkdown.replace(/\r\n/g, '\n').trim();
  const normalizedBody = body.replace(/\r\n/g, '\n');
  const rows = normalizedBody.length === 0 ? [] : normalizedBody.split('\n');

  let matchStart = -1;
  let matchEnd = rows.length;
  let inFence = false;

  for (let i = 0; i < rows.length; i++) {
    const line = rows[i] ?? '';
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const h2 = /^##\s+(.+?)\s*$/.exec(line);
    if (!h2) continue;
    if (matchStart === -1) {
      if (foldHeading(h2[1] ?? '') === targetKey) {
        matchStart = i;
      }
    } else {
      matchEnd = i;
      break;
    }
  }

  const blockLines = content.length > 0 ? [`## ${cleanHeading}`, '', content] : [`## ${cleanHeading}`];

  if (matchStart !== -1) {
    const before = rows.slice(0, matchStart);
    const after = rows.slice(matchEnd);
    const merged: string[] = [];
    if (before.length > 0) {
      // Preserve everything before the heading, ensuring a single blank line before if non-empty.
      let end = before.length;
      while (end > 0 && (before[end - 1] ?? '').trim() === '') end--;
      if (end > 0) {
        merged.push(...before.slice(0, end), '');
      }
    }
    merged.push(...blockLines);
    if (after.length > 0) {
      let start = 0;
      while (start < after.length && (after[start] ?? '').trim() === '') start++;
      if (start < after.length) {
        merged.push('', ...after.slice(start));
      }
    }
    return merged.join('\n');
  }

  // Heading does not exist yet.
  const trimmedBody = normalizedBody.trim();
  if (trimmedBody.length === 0) {
    return blockLines.join('\n');
  }
  if (targetKey === 'plan') {
    return `${blockLines.join('\n')}\n\n${trimmedBody}`;
  }
  return `${trimmedBody}\n\n${blockLines.join('\n')}`;
}

/**
 * Combines initial content passed to `daily_note(action: "create", markdown)`
 * with the standard daily template so the template sections stay intact and
 * the day's plan sits at the top.
 */
export function composeDailyNoteWithTemplate(markdown: string, template = dailyNoteBody()): string {
  const clean = markdown.replace(/\r\n/g, '\n').trim();
  if (!clean) return template;
  const hasTemplateSection = /^##\s+(?:Bugün ne yaptım|Yarın için)\b/im.test(clean);
  if (hasTemplateSection) return clean;
  if (/^##\s+/m.test(clean)) {
    return `${clean}\n\n${template}`;
  }
  return setMarkdownSection(template, 'Plan', clean);
}

const HANDLE_REF_RE = /\[(T(?:\d+|[0-9a-f]{8}))\]/gi;
const WIKILINK_TASK_RE = /\[\[task:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\|[^\]]*)?\]\]/gi;

/** Extracts `[T…]` handles and `[[task:<uuid>|…]]` links outside fenced code blocks. */
export function extractDailyNoteTaskRefs(body: string): DailyNoteTaskRef[] {
  const refs: DailyNoteTaskRef[] = [];
  const seen = new Set<string>();
  const linesList = body.replace(/\r\n/g, '\n').split('\n');
  let inFence = false;

  for (const line of linesList) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    HANDLE_REF_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = HANDLE_REF_RE.exec(line)) !== null) {
      const raw = (m[1] ?? '').toUpperCase();
      // Preserve lowercase hex if 8-hex permanent code, uppercase leading T.
      const handle = raw.length === 9 && /^[0-9A-F]{8}$/.test(raw.slice(1))
        ? `T${raw.slice(1).toLowerCase()}`
        : raw;
      const key = `h:${handle}`;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ kind: 'handle', handle });
      }
    }

    WIKILINK_TASK_RE.lastIndex = 0;
    while ((m = WIKILINK_TASK_RE.exec(line)) !== null) {
      const taskId = (m[1] ?? '').toLowerCase();
      const key = `u:${taskId}`;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ kind: 'uuid', taskId });
      }
    }
  }

  return refs;
}

/**
 * Checks every task reference in a daily note against live tasks on the note's
 * date. Reports tasks that moved to another day, are already completed, or were
 * removed/skipped.
 */
export function checkDailyNotePlan({
  body,
  noteDate,
  tasksById,
  resolveHandle,
  formatHandle,
}: {
  body: string;
  noteDate: IsoDate;
  tasksById: ReadonlyMap<string, DailyNoteTaskSnapshot>;
  resolveHandle: (handle: string) => string | null;
  formatHandle?: (taskId: string) => string | null;
}): DailyNotePlanWarning[] {
  const refs = extractDailyNoteTaskRefs(body);
  const warnings: DailyNotePlanWarning[] = [];
  const seenTaskIds = new Set<string>();

  for (const ref of refs) {
    const taskId = ref.kind === 'uuid' ? ref.taskId : resolveHandle(ref.handle);
    const label =
      ref.kind === 'handle'
        ? ref.handle
        : (formatHandle?.(ref.taskId) ?? `task:${ref.taskId.slice(0, 8)}`);

    if (!taskId) {
      warnings.push({ task: label, noteDate, taskDay: null, status: 'removed' });
      continue;
    }
    if (seenTaskIds.has(taskId)) continue;
    seenTaskIds.add(taskId);

    const task = tasksById.get(taskId);
    if (!task || task.status === 'skipped') {
      warnings.push({ task: label, noteDate, taskDay: null, status: 'removed' });
    } else if (task.status === 'completed') {
      warnings.push({ task: label, noteDate, taskDay: task.dueDate, status: 'done' });
    } else if (task.dueDate !== noteDate) {
      warnings.push({ task: label, noteDate, taskDay: task.dueDate, status: 'moved' });
    }
  }

  return warnings;
}
