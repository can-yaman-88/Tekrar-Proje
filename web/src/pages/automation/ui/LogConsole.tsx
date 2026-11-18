import { type AutomationLog, type AutomationLogLevel, type AutomationLogSource, LOG_SOURCE_FILE, LOG_SOURCE_LABEL } from '@entities/automation';
import { cn } from '@shared/lib/cn';
import { Spinner } from '@shared/ui';
import { ArrowDownToLine, ChevronUp } from 'lucide-react';
import { Fragment, type ReactNode, type UIEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

/**
 * The colours of examiner_5.py's own log panel (its ANSI palette on
 * #1e1f22), so the console reads like the desktop app it replaces. Dark in
 * both themes: a terminal is a terminal.
 */
const PALETTE = {
  background: '#1e1f22',
  foreground: '#d7dae0',
  red: '#ef6b73',
  green: '#7fd18b',
  yellow: '#e5c07b',
  blue: '#61afef',
  magenta: '#c678dd',
  cyan: '#56b6c2',
  dim: '#7f848e',
} as const;

const SOURCE_COLOR: Record<AutomationLogSource, string> = {
  sync: PALETTE.cyan,
  main: PALETTE.magenta,
  examiner: PALETTE.blue,
};

const LEVEL_ICON: Record<AutomationLogLevel, { glyph: string; color: string }> = {
  info: { glyph: 'ℹ', color: PALETTE.blue },
  ok: { glyph: '✓', color: PALETTE.green },
  warn: { glyph: '⚠', color: PALETTE.yellow },
  error: { glyph: '✗', color: PALETTE.red },
  fix: { glyph: '💡', color: PALETTE.yellow },
  step: { glyph: '▸', color: PALETTE.cyan },
  header: { glyph: '', color: PALETTE.magenta },
  sub: { glyph: '', color: PALETTE.foreground },
};

const time = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const day = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' });

function timeOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : time.format(date);
}

function dayOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : day.format(date);
}

/** The message with the search term marked. */
function highlighted(text: string, term: string): ReactNode {
  if (!term) return text;
  const lower = text.toLocaleLowerCase('tr');
  const needle = term.toLocaleLowerCase('tr');
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + needle.length)) {
    if (at > from) parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="rounded-sm bg-[#e5c07b]/35 px-0.5 text-inherit">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

/** "[2/3] API'ye gönderiliyor…" → ["[2/3] ", "API'ye gönderiliyor…"], for a step line. */
function stepParts(line: AutomationLog): [string, string] | null {
  if (line.level !== 'step') return null;
  const match = /^(\[\d+\/\d+\]\s*)([\s\S]*)$/.exec(line.message);
  return match ? [match[1] ?? '', match[2] ?? ''] : null;
}

export interface LogConsoleProps {
  lines: readonly AutomationLog[];
  /** Job id → title, for the chip at the end of a job's lines (left out inside a job's own card). */
  jobTitles?: ReadonlyMap<string, string>;
  onJobClick?: (jobId: string) => void;
  loading?: boolean;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => void;
  search?: string;
  emptyText?: string;
  className?: string;
  /** A short console inside a job's card: no source chips for its one script. */
  compact?: boolean;
  label: string;
}

/**
 * The scripts' console: every line with its time, the script that wrote it
 * and its kind, headers as section breaks, "[2/3]" steps in cyan, errors in
 * red with the 💡 fix beneath. It follows new lines while scrolled to the
 * bottom; scrolled up, it holds still and offers a way back down.
 */
export function LogConsole({
  lines,
  jobTitles,
  onJobClick,
  loading = false,
  hasOlder = false,
  loadingOlder = false,
  onLoadOlder,
  search = '',
  emptyText = 'Henüz log yok.',
  className,
  compact = false,
  label,
}: LogConsoleProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const lastCount = useRef(lines.length);
  const firstId = useRef<number | undefined>(lines[0]?.id);
  const heightBefore = useRef(0);

  // Older lines put on top keep the view where it was; new lines at the bottom follow, or count.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const prepended = firstId.current !== undefined && lines[0] !== undefined && lines[0].id < firstId.current;
    if (prepended) box.scrollTop += box.scrollHeight - heightBefore.current;
    else if (following) box.scrollTop = box.scrollHeight;
    firstId.current = lines[0]?.id;
    heightBefore.current = box.scrollHeight;
  }, [lines, following]);

  useEffect(() => {
    const added = lines.length - lastCount.current;
    lastCount.current = lines.length;
    if (added > 0 && !following) setUnseen((count) => count + added);
  }, [lines, following]);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const box = event.currentTarget;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
    if (atBottom !== following) setFollowing(atBottom);
    if (atBottom) setUnseen(0);
    heightBefore.current = box.scrollHeight;
  };

  const toBottom = () => {
    const box = ref.current;
    if (box) box.scrollTop = box.scrollHeight;
    setFollowing(true);
    setUnseen(0);
  };

  // A job's chip where its run of lines starts, not on every line.
  const runStarts = useMemo(() => {
    const starts = new Set<number>();
    let previous: string | null | undefined;
    for (const line of lines) {
      if (line.jobId && line.jobId !== previous) starts.add(line.id);
      previous = line.jobId;
    }
    return starts;
  }, [lines]);

  // A thin "22 Eki" rule where the day changes.
  const dayBreaks = useMemo(() => {
    const breaks = new Map<number, string>();
    if (compact) return breaks;
    let previous = '';
    for (const line of lines) {
      const lineDay = dayOf(line.at);
      if (lineDay !== previous) breaks.set(line.id, lineDay);
      previous = lineDay;
    }
    return breaks;
  }, [lines, compact]);

  return (
    <div
      className={cn('relative overflow-hidden rounded-xl border border-black/40 shadow-soft', className)}
      style={{ background: PALETTE.background }}
    >
      <div
        ref={ref}
        onScroll={onScroll}
        role="log"
        aria-label={label}
        aria-live="off"
        tabIndex={0}
        className="h-full overflow-auto px-3 py-2.5 font-mono text-[12.5px] leading-[1.6] focus-visible:outline-none"
        style={{ color: PALETTE.foreground }}
      >
        {hasOlder && onLoadOlder ? (
          <div className="mb-2 flex justify-center">
            <button
              type="button"
              onClick={onLoadOlder}
              disabled={loadingOlder}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1 font-sans text-xs text-[#9aa3af] hover:bg-white/5 hover:text-white disabled:opacity-60"
            >
              {loadingOlder ? <Spinner className="size-3.5" /> : <ChevronUp className="size-3.5" aria-hidden />}
              Daha eski satırlar
            </button>
          </div>
        ) : null}

        {loading && lines.length === 0 ? (
          <p className="flex items-center gap-2 py-6 font-sans text-sm" style={{ color: PALETTE.dim }}>
            <Spinner className="size-4" /> Loglar yükleniyor…
          </p>
        ) : lines.length === 0 ? (
          <p className="py-6 font-sans text-sm" style={{ color: PALETTE.dim }}>
            {emptyText}
          </p>
        ) : null}

        {lines.map((line) => {
          const dayBreak = dayBreaks.get(line.id);
          const icon = LEVEL_ICON[line.level];
          const jobTitle = !compact && line.jobId && runStarts.has(line.id) ? jobTitles?.get(line.jobId) : undefined;
          return (
            <Fragment key={line.id}>
              {dayBreak ? (
                <div className="my-2 flex items-center gap-2 font-sans text-[11px] tracking-wide uppercase" style={{ color: PALETTE.dim }}>
                  <span className="h-px flex-1 bg-white/10" />
                  {dayBreak}
                  <span className="h-px flex-1 bg-white/10" />
                </div>
              ) : null}
              {line.level === 'header' ? (
                <div className="mt-3 mb-1 border-y border-white/10 py-1 font-semibold" style={{ color: PALETTE.magenta }}>
                  <span className="mr-2 font-normal" style={{ color: PALETTE.dim }}>
                    {timeOf(line.at)}
                  </span>
                  {highlighted(line.message, search)}
                </div>
              ) : (
                <div
                  className={cn(
                    'group flex gap-2 [contain-intrinsic-size:auto_20px] [content-visibility:auto]',
                    line.level === 'sub' && 'mt-1.5 font-semibold',
                  )}
                >
                  <span className="shrink-0 tabular-nums select-none" style={{ color: PALETTE.dim }}>
                    {timeOf(line.at)}
                  </span>
                  {!compact ? (
                    <span
                      className="w-[3.25rem] shrink-0 truncate font-sans text-[11px] leading-[1.9] font-medium select-none"
                      style={{ color: SOURCE_COLOR[line.source] }}
                      title={LOG_SOURCE_FILE[line.source]}
                    >
                      {LOG_SOURCE_LABEL[line.source]}
                    </span>
                  ) : null}
                  <span
                    className={cn('w-4 shrink-0 text-center select-none', line.level === 'fix' && 'ml-4')}
                    style={{ color: icon.color }}
                    aria-hidden
                  >
                    {icon.glyph}
                  </span>
                  <span
                    className="min-w-0 flex-1 break-words whitespace-pre-wrap"
                    style={{
                      color:
                        line.level === 'error'
                          ? PALETTE.red
                          : line.level === 'fix' || line.level === 'warn'
                            ? PALETTE.yellow
                            : line.level === 'ok'
                              ? '#c8e6cc'
                              : undefined,
                    }}
                  >
                    {stepParts(line) ? (
                      <>
                        <span style={{ color: PALETTE.cyan }}>{stepParts(line)?.[0]}</span>
                        {highlighted(stepParts(line)?.[1] ?? '', search)}
                      </>
                    ) : (
                      highlighted(line.message, search)
                    )}
                  </span>
                  {jobTitle ? (
                    <button
                      type="button"
                      onClick={() => line.jobId && onJobClick?.(line.jobId)}
                      className="hidden max-w-[14rem] shrink-0 truncate rounded px-1.5 font-sans text-[11px] leading-[1.9] text-[#9aa3af] opacity-70 group-hover:opacity-100 hover:bg-white/10 hover:text-white sm:block"
                      title={`Yalnızca bu işin logları: ${jobTitle}`}
                    >
                      {jobTitle}
                    </button>
                  ) : null}
                </div>
              )}
            </Fragment>
          );
        })}
      </div>

      {!following ? (
        <button
          type="button"
          onClick={toBottom}
          className="absolute right-4 bottom-3 inline-flex items-center gap-1.5 rounded-full bg-[#61afef] px-3 py-1.5 font-sans text-xs font-semibold text-[#1e1f22] shadow-raised hover:bg-[#7cbdf2]"
        >
          <ArrowDownToLine className="size-3.5" aria-hidden />
          {unseen > 0 ? `${unseen} yeni satır` : 'En alta in'}
        </button>
      ) : null}
    </div>
  );
}
