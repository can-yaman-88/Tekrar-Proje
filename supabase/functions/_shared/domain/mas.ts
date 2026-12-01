// MAS rules that do not touch the network: the same in the Edge Functions and
// on the MAS page, so the day's pulse, the radar's filter and what is kept of
// a model's answer never disagree between the two.
import {
  MAS_DEFAULT_MINUTES,
  MAS_MAX_MINUTES,
  MAS_MIN_MINUTES,
  MAS_NOTE_MAX,
  MAS_SCRATCH_MAX_TASKS,
  MAS_TITLE_MAX,
  RADAR_SUMMARY_MAX,
  type MasAssistDraft,
  type MasLinkKind,
  type MasProposal,
  type MasScratchDraft,
  type MasScratchTask,
  type RadarCategory,
  type RadarTriageDraft,
} from '../contracts/mas.contract.ts';
import type { IsoDate } from '../contracts/enums.contract.ts';
import { addDays } from './dates.ts';

/** A MAS task's minutes: 15 unless said otherwise, kept to 5–480. */
export function clampMasMinutes(minutes: number | null | undefined): number {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return MAS_DEFAULT_MINUTES;
  return Math.min(MAS_MAX_MINUTES, Math.max(MAS_MIN_MINUTES, Math.round(minutes)));
}

/** Project work takes from the study budget; an everyday job does not — until the student says otherwise. */
export const defaultConsumesCapacity = (projectId: string | null): boolean => projectId !== null;

/** One line of text, trimmed to a length, with whitespace collapsed. */
export function oneLine(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

// ---------------------------------------------------------------------------
// Günün Nabzı: what today holds, study and MAS side by side.
// ---------------------------------------------------------------------------

export interface PulseTask {
  scheduledDate: IsoDate | null;
  estimatedMinutes: number;
  consumesCapacity: boolean;
  status: 'todo' | 'done' | 'skipped';
}

export interface DayPulse {
  /** The day's deep-focus budget (what the planners give study work before MAS). */
  capacityMinutes: number;
  /** Study work on the day, finished or not. */
  academicMinutes: number;
  /** MAS deep work on the day (consumes_capacity), finished or not. */
  deepMinutes: number;
  /** What is left: never below zero. */
  freeMinutes: number;
  /** How far the day is over its budget; 0 when it is not. */
  overMinutes: number;
  /** Routine MAS jobs on the day still to do (they never touch the budget). */
  routineCount: number;
  routineMinutes: number;
}

export function dayPulse(input: {
  date: IsoDate;
  capacityMinutes: number;
  academicMinutes: number;
  masTasks: readonly PulseTask[];
}): DayPulse {
  let deepMinutes = 0;
  let routineCount = 0;
  let routineMinutes = 0;
  for (const task of input.masTasks) {
    if (task.scheduledDate !== input.date || task.status === 'skipped') continue;
    const minutes = clampMasMinutes(task.estimatedMinutes);
    if (task.consumesCapacity) deepMinutes += minutes;
    else if (task.status === 'todo') {
      routineCount += 1;
      routineMinutes += minutes;
    }
  }
  const capacity = Math.max(0, Math.round(input.capacityMinutes));
  const academic = Math.max(0, Math.round(input.academicMinutes));
  const used = academic + deepMinutes;
  return {
    capacityMinutes: capacity,
    academicMinutes: academic,
    deepMinutes,
    freeMinutes: Math.max(0, capacity - used),
    overMinutes: Math.max(0, used - capacity),
    routineCount,
    routineMinutes,
  };
}

// ---------------------------------------------------------------------------
// Gmail radar: which threads are still waiting on someone other than the student.
// ---------------------------------------------------------------------------

/** A message of a thread, as `threads.get?format=metadata` returns it. */
export interface GmailMessageMeta {
  id: string;
  labelIds: readonly string[];
  /** Milliseconds since the epoch, as a string (Gmail's own format). */
  internalDate: string;
  snippet: string;
  from: string;
  subject: string;
}

export interface GmailThreadMeta {
  id: string;
  messages: readonly GmailMessageMeta[];
}

/** "Ayşe Yılmaz <ayse@uni.edu>" → "ayse@uni.edu"; a bare address stays as it is. */
export function emailOf(from: string): string {
  const match = from.match(/<([^<>\s]+@[^<>\s]+)>/);
  return (match?.[1] ?? from).trim().toLowerCase();
}

/** The last message that was actually sent (drafts are not), newest by Gmail's own clock. */
export function lastSentMessage(thread: GmailThreadMeta): GmailMessageMeta | null {
  let last: GmailMessageMeta | null = null;
  for (const message of thread.messages) {
    if (message.labelIds.includes('DRAFT')) continue;
    if (last === null || Number(message.internalDate) >= Number(last.internalDate)) last = message;
  }
  return last;
}

/** The student had the last word: the thread is answered, nothing waits on them. */
export function isAnsweredByMe(thread: GmailThreadMeta, myEmail: string | null): boolean {
  const last = lastSentMessage(thread);
  if (last === null) return true;
  if (last.labelIds.includes('SENT')) return true;
  return myEmail !== null && emailOf(last.from) === myEmail.trim().toLowerCase();
}

export interface RadarCandidate {
  threadId: string;
  messageId: string;
  sender: string;
  subject: string;
  snippet: string;
  receivedAt: string;
  unread: boolean;
}

/**
 * The threads worth showing a model: not answered by the student, and not on
 * the radar already (pending, converted or dismissed — a thread is triaged once).
 */
export function radarCandidates(
  threads: readonly GmailThreadMeta[],
  myEmail: string | null,
  knownThreadIds: ReadonlySet<string>,
): RadarCandidate[] {
  const out: RadarCandidate[] = [];
  for (const thread of threads) {
    if (knownThreadIds.has(thread.id) || isAnsweredByMe(thread, myEmail)) continue;
    const last = lastSentMessage(thread);
    if (last === null) continue;
    const received = Number(last.internalDate);
    out.push({
      threadId: thread.id,
      messageId: last.id,
      sender: oneLine(last.from, 320),
      subject: oneLine(last.subject, 500),
      snippet: oneLine(decodeEntities(last.snippet), 500),
      receivedAt: new Date(Number.isFinite(received) ? received : Date.now()).toISOString(),
      unread: thread.messages.some((message) => message.labelIds.includes('UNREAD')),
    });
  }
  return out;
}

/** Gmail's snippets come HTML-escaped ("&#39;", "&amp;"). */
export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export interface RadarPick {
  candidate: RadarCandidate;
  category: RadarCategory;
  summary: string;
}

/**
 * What is kept of the model's triage: known handles only, each once, with a
 * one-sentence summary that fits the column. An empty summary is not a reason.
 */
export function cleanRadarPicks(draft: RadarTriageDraft, byHandle: ReadonlyMap<string, RadarCandidate>): RadarPick[] {
  const picks: RadarPick[] = [];
  const seen = new Set<string>();
  for (const pick of draft.picks) {
    const handle = pick.handle.trim().replace(/^\[|\]$/g, '').toUpperCase();
    const candidate = byHandle.get(handle);
    if (!candidate || seen.has(handle)) continue;
    const summary = oneLine(pick.summary, RADAR_SUMMARY_MAX);
    if (summary.length < 3) continue;
    seen.add(handle);
    picks.push({ candidate, category: pick.category, summary });
  }
  return picks;
}

/** The thread in Gmail, in the right account when the address is known. */
export function gmailThreadUrl(threadId: string, email: string | null = null): string {
  const account = email ? `?authuser=${encodeURIComponent(email)}` : '0/';
  return `https://mail.google.com/mail/u/${account}#all/${encodeURIComponent(threadId)}`;
}

// ---------------------------------------------------------------------------
// The command box: what is kept of the model's proposals.
// ---------------------------------------------------------------------------

/** How far ahead the assistant may put a MAS task. */
export const MAS_ASSIST_MAX_DAYS_AHEAD = 60;
const MAX_PROPOSALS = 8;

export interface AssistProject {
  id: string;
  title: string;
}

export interface AssistOpenTask {
  id: string;
  title: string;
  scheduledDate: IsoDate | null;
}

/** A weekly milestone a proposed task may serve (W… to the model). */
export interface AssistMilestone {
  id: string;
  title: string;
  /** The goal's project: a task for the milestone belongs to it unless the model named another. */
  projectId: string | null;
  projectTitle: string | null;
}

const dayAhead = (today: IsoDate, inDays: number): IsoDate =>
  addDays(today, Math.min(MAS_ASSIST_MAX_DAYS_AHEAD, Math.max(0, Math.round(inDays))));

/**
 * Turns the model's draft into proposals the app can write as they are:
 * project and milestone handles that exist, minutes kept to 5–480, days
 * inside the next two months, moves only of open MAS tasks (a study task's
 * handle is not a G…). A task for a milestone takes its goal's project when
 * the model named none.
 */
export function cleanAssistDraft(
  draft: MasAssistDraft,
  ctx: {
    today: IsoDate;
    projectByHandle: ReadonlyMap<string, AssistProject>;
    openTaskByHandle: ReadonlyMap<string, AssistOpenTask>;
    milestoneByHandle?: ReadonlyMap<string, AssistMilestone>;
  },
): MasProposal[] {
  const key = (handle: string | null) => (handle ?? '').trim().replace(/^\[|\]$/g, '').toUpperCase();
  const proposals: MasProposal[] = [];

  for (const task of draft.newTasks) {
    const title = oneLine(task.title, MAS_TITLE_MAX);
    if (title.length === 0) continue;
    const milestone = task.milestoneHandle ? ctx.milestoneByHandle?.get(key(task.milestoneHandle)) : undefined;
    const named = task.projectHandle === null ? undefined : ctx.projectByHandle.get(key(task.projectHandle));
    const project = named ?? (milestone?.projectId ? { id: milestone.projectId, title: milestone.projectTitle ?? '' } : undefined);
    const projectId = project?.id ?? null;
    proposals.push({
      kind: 'new_task',
      title,
      projectId,
      projectTitle: project?.title || null,
      scheduledDate: task.inDays === null || !Number.isFinite(task.inDays) ? null : dayAhead(ctx.today, task.inDays),
      estimatedMinutes: clampMasMinutes(task.minutes),
      // Work toward a milestone is deep work, unless the model said otherwise.
      consumesCapacity: task.consumesCapacity ?? (milestone ? true : defaultConsumesCapacity(projectId)),
      milestoneId: milestone?.id ?? null,
      milestoneTitle: milestone?.title ?? null,
    });
  }

  const moved = new Set<string>();
  for (const move of draft.moves) {
    const task = ctx.openTaskByHandle.get(key(move.taskHandle));
    if (!task || moved.has(task.id) || !Number.isFinite(move.inDays)) continue;
    const scheduledDate = dayAhead(ctx.today, move.inDays);
    if (scheduledDate === task.scheduledDate) continue;
    moved.add(task.id);
    proposals.push({ kind: 'move_task', taskId: task.id, taskTitle: task.title, scheduledDate });
  }

  return proposals.slice(0, MAX_PROPOSALS);
}

/** The assistant's reply, kept to three sentences' worth of one paragraph. */
export function cleanAssistReply(reply: string): string | null {
  const clean = oneLine(reply, 500);
  return clean.length < 2 ? null : clean;
}

// ---------------------------------------------------------------------------
// "Notlardan görev çıkar": the project's scratchpad, read for its pool.
// ---------------------------------------------------------------------------

/** Lower case, Turkish letters folded, punctuation and spacing gone: "Auth testleri!" ≈ "auth testleri". */
export function titleKey(title: string): string {
  return title
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşü]/g, (letter) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[letter] ?? letter)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const OPEN_ITEM = /^\s*(?:[-*+]\s*)?\[\s\]\s+(.+)$/;
const TODO_ITEM = /^\s*(?:[-*+]\s*)?(?:TODO|YAPILACAK)\s*[:\-–]\s*(.+)$/i;
/** "(45 dk)", "~30 dk", "1 sa", "1,5 saat" at the end of an item. */
const ITEM_MINUTES = /[\s(~]*(\d+(?:[.,]\d+)?)\s*(dk|dakika|sa|saat)\)?\s*$/i;

/**
 * Without a model: the scratchpad's open checkbox lines ("- [ ] …", "[ ] …")
 * and TODO lines, each a task — "(45 dk)" or "1 sa" at its end read as its
 * minutes. A ticked box ("- [x] …") is done and is left out.
 */
export function scratchFallback(text: string, existing: readonly string[] = []): MasScratchTask[] {
  const seen = new Set(existing.map(titleKey));
  const out: MasScratchTask[] = [];
  for (const line of text.split(/\r?\n/)) {
    const item = OPEN_ITEM.exec(line)?.[1] ?? TODO_ITEM.exec(line)?.[1];
    if (!item) continue;
    let title = item.trim();
    let minutes: number | null = null;
    const timed = ITEM_MINUTES.exec(title);
    if (timed) {
      const value = Number(timed[1]!.replace(',', '.'));
      minutes = /^s/i.test(timed[2]!) ? value * 60 : value;
      title = title.slice(0, timed.index).trim();
    }
    title = oneLine(title, MAS_TITLE_MAX);
    const key = titleKey(title);
    if (title.length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push({ title, minutes: clampMasMinutes(minutes ?? MAS_DEFAULT_MINUTES), pageId: null, note: null });
    if (out.length >= MAS_SCRATCH_MAX_TASKS) break;
  }
  return out;
}

/**
 * What is kept of the model's tasks: a title of two characters or more, not
 * one the project already has (or one already kept), minutes clamped
 * (30 when unknown — a model leaving it out means "a sitting"), a page only
 * when its number was listed, at most {@link MAS_SCRATCH_MAX_TASKS}.
 */
export function cleanScratchDraft(
  draft: MasScratchDraft,
  pages: readonly { id: string }[],
  existing: readonly string[],
): MasScratchTask[] {
  const seen = new Set(existing.map(titleKey));
  const out: MasScratchTask[] = [];
  for (const task of draft.tasks) {
    const title = oneLine(task.title ?? '', MAS_TITLE_MAX);
    const key = titleKey(title);
    if (title.length < 2 || !key || seen.has(key)) continue;
    seen.add(key);
    const number = task.pageNumber === null || task.pageNumber === undefined ? NaN : Math.round(task.pageNumber);
    const note = task.note ? oneLine(task.note, MAS_NOTE_MAX) : '';
    out.push({
      title,
      minutes: clampMasMinutes(task.minutes ?? 30),
      pageId: Number.isFinite(number) && number >= 1 && number <= pages.length ? pages[number - 1]!.id : null,
      note: note.length >= 3 ? note : null,
    });
    if (out.length >= MAS_SCRATCH_MAX_TASKS) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// A project's quick links: what an address is, and how it is shown.
// ---------------------------------------------------------------------------

/** What an address most likely is: GitHub is a repo, Figma a design… */
export function guessLinkKind(url: string): MasLinkKind {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'other';
  }
  if (/(^|\.)(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/.test(host)) return 'repo';
  if (/(^|\.)(figma\.com|canva\.com|excalidraw\.com|miro\.com|penpot\.app)$/.test(host)) return 'design';
  if (/(^|\.)(notion\.so|notion\.site|docs\.google\.com|readthedocs\.io|gitbook\.io)$/.test(host) || host.startsWith('docs.')) return 'docs';
  if (/(^|\.)(vercel\.app|netlify\.app|pages\.dev|github\.io|onrender\.com|fly\.dev)$/.test(host)) return 'live';
  return 'other';
}

/** "github.com/can/tekrar" → a label the shelf can show. */
export function linkLabelOf(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.hostname.replace(/^www\./, '')}${path && path !== '/' ? path : ''}`.slice(0, 60);
  } catch {
    return url.slice(0, 60);
  }
}

/** The address as typed, made one the browser can open ("github.com/x" → "https://github.com/x"); null when it is not one. */
export function normaliseLinkUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

