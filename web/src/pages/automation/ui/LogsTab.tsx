import {
  AUTOMATION_LOG_SOURCES_LIST,
  type AutomationJob,
  type AutomationLog,
  type AutomationLogSource,
  JOB_KIND_LABEL,
  LOG_SOURCE_FILE,
  LOG_SOURCE_LABEL,
  useLogStream,
} from '@entities/automation';
import { cn } from '@shared/lib/cn';
import { showToast } from '@shared/lib/toast';
import { Button, Card, Switch, ToggleChip } from '@shared/ui';
import { Copy, Download, Eraser, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { LogConsole } from './LogConsole';

type LevelFilter = 'all' | 'warn' | 'error';
/** '' = every job and none; 'none' = only the worker's own lines (start, Drive, folder). */
type JobFilter = string;

const LEVELS: Record<LevelFilter, (line: AutomationLog) => boolean> = {
  all: () => true,
  warn: (line) => line.level === 'warn' || line.level === 'error' || line.level === 'fix',
  error: (line) => line.level === 'error' || line.level === 'fix',
};

const GLYPH: Record<AutomationLog['level'], string> = {
  info: 'ℹ ',
  ok: '✅',
  warn: '⚠️ ',
  error: '❌',
  fix: '💡',
  step: '▸ ',
  header: '══',
  sub: '──',
};

/** The lines as the scripts' own .log files would have them. */
function asLogFile(lines: readonly AutomationLog[], titles: ReadonlyMap<string, string>): string {
  return lines
    .map((line) => {
      const date = new Date(line.at);
      const stamp = Number.isNaN(date.getTime())
        ? line.at
        : `${date.toLocaleDateString('sv-SE')} ${date.toLocaleTimeString('tr-TR', { hour12: false })}`;
      const job = line.jobId ? ` [${titles.get(line.jobId) ?? line.jobId.slice(0, 8)}]` : '';
      return `${stamp} | ${LOG_SOURCE_FILE[line.source].padEnd(13)} | ${GLYPH[line.level]} ${line.message}${job}`;
    })
    .join('\n');
}

export interface LogsTabProps {
  jobs: readonly AutomationJob[];
  jobTitles: ReadonlyMap<string, string>;
  /** A job to open on (from a job card or ?job=). */
  initialJob: string | null;
}

/**
 * "Loglar": sync.py, main.py and examiner_5.py in one console, as the site
 * got their lines — filtered by script, level and job, searchable, live.
 */
export function LogsTab({ jobs, jobTitles, initialJob }: LogsTabProps) {
  const [jobFilter, setJobFilter] = useState<JobFilter>(initialJob ?? '');
  const [sources, setSources] = useState<ReadonlySet<AutomationLogSource>>(new Set(AUTOMATION_LOG_SOURCES_LIST));
  const [level, setLevel] = useState<LevelFilter>('all');
  const [query, setQuery] = useState('');
  const [live, setLive] = useState(true);
  const [clearedBefore, setClearedBefore] = useState(0);
  const [shownJob, setShownJob] = useState(initialJob);
  if (initialJob !== shownJob) {
    setShownJob(initialJob);
    if (initialJob) {
      setJobFilter(initialJob);
      setClearedBefore(0);
    }
  }
  const chooseJob = (id: JobFilter) => {
    setJobFilter(id);
    setClearedBefore(0);
  };

  const stream = useLogStream(jobFilter && jobFilter !== 'none' ? jobFilter : null, { live, pageSize: 500 });

  const term = query.trim();
  const shown = useMemo(() => {
    const needle = term.toLocaleLowerCase('tr');
    return stream.lines.filter(
      (line) =>
        line.id > clearedBefore &&
        sources.has(line.source) &&
        LEVELS[level](line) &&
        (jobFilter !== 'none' || line.jobId === null) &&
        (!needle || line.message.toLocaleLowerCase('tr').includes(needle)),
    );
  }, [stream.lines, clearedBefore, sources, level, jobFilter, term]);

  const counts = useMemo(() => {
    const result: Record<AutomationLogSource, number> = { sync: 0, main: 0, examiner: 0 };
    for (const line of stream.lines) if (line.id > clearedBefore) result[line.source]++;
    return result;
  }, [stream.lines, clearedBefore]);
  const errors = stream.lines.filter((line) => line.id > clearedBefore && line.level === 'error').length;

  const toggleSource = (source: AutomationLogSource) =>
    setSources((current) => {
      const next = new Set(current);
      if (next.has(source) && next.size > 1) next.delete(source);
      else next.add(source);
      return next;
    });

  const download = () => {
    const blob = new Blob([asLogFile(shown, jobTitles)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `not-otomasyonu-${new Date().toISOString().slice(0, 10)}.log`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copy = () =>
    void navigator.clipboard.writeText(asLogFile(shown, jobTitles)).then(
      () => showToast(`${shown.length} satır kopyalandı.`, 'success'),
      () => showToast('Kopyalanamadı.', 'danger'),
    );

  const recentJobs = jobs.slice(0, 60);

  return (
    <div className="space-y-3">
      <Card className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Script">
            {AUTOMATION_LOG_SOURCES_LIST.map((source) => (
              <ToggleChip key={source} selected={sources.has(source)} count={counts[source]} onClick={() => toggleSource(source)}>
                <span title={LOG_SOURCE_FILE[source]}>
                  {LOG_SOURCE_LABEL[source]} <span className="font-mono text-[11px] opacity-70">{LOG_SOURCE_FILE[source]}</span>
                </span>
              </ToggleChip>
            ))}
          </div>
          <select
            aria-label="Seviye"
            value={level}
            onChange={(event) => setLevel(event.target.value as LevelFilter)}
            className="h-8 rounded-lg border border-border bg-surface px-2 text-[13px] text-fg shadow-soft"
          >
            <option value="all">Tüm satırlar</option>
            <option value="warn">Uyarı ve hatalar</option>
            <option value="error">Yalnızca hatalar{errors ? ` (${errors})` : ''}</option>
          </select>
          <select
            aria-label="İş"
            value={jobFilter}
            onChange={(event) => chooseJob(event.target.value)}
            className="h-8 max-w-[16rem] rounded-lg border border-border bg-surface px-2 text-[13px] text-fg shadow-soft"
          >
            <option value="">Tüm işler</option>
            <option value="none">Yalnızca çalıştırıcının kendisi</option>
            {recentJobs.map((job) => (
              <option key={job.id} value={job.id}>
                {JOB_KIND_LABEL[job.kind]}: {job.title}
              </option>
            ))}
          </select>
          <label className="flex h-8 min-w-44 flex-1 items-center gap-2 rounded-lg border border-border bg-surface px-2.5 shadow-soft focus-within:border-primary">
            <Search className="size-3.5 text-fg-subtle" aria-hidden />
            <span className="sr-only">Loglarda ara</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Loglarda ara…"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-fg-subtle"
            />
            {query ? (
              <button type="button" onClick={() => setQuery('')} aria-label="Aramayı temizle" className="text-fg-subtle hover:text-fg">
                <X className="size-3.5" aria-hidden />
              </button>
            ) : null}
          </label>
          <label className="flex items-center gap-2 px-1 text-[13px] text-fg-muted">
            <Switch checked={live} onChange={setLive} label="Canlı" />
            <span className={cn('inline-flex items-center gap-1.5', live && 'text-success')}>
              {live ? <span className="size-1.5 animate-pulse rounded-full bg-success" aria-hidden /> : null}
              Canlı
            </span>
          </label>
          <div className="ml-auto flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              icon={Eraser}
              onClick={() => setClearedBefore(stream.lines.at(-1)?.id ?? 0)}
              title="Görünümü temizle (loglar silinmez)"
            >
              Temizle
            </Button>
            <Button size="sm" variant="ghost" icon={Copy} onClick={copy} disabled={shown.length === 0}>
              Kopyala
            </Button>
            <Button size="sm" variant="ghost" icon={Download} onClick={download} disabled={shown.length === 0}>
              İndir
            </Button>
          </div>
        </div>
      </Card>

      <LogConsole
        label="Otomasyon logları"
        lines={shown}
        jobTitles={jobTitles}
        onJobClick={chooseJob}
        loading={stream.loading}
        hasOlder={stream.hasOlder && clearedBefore === 0}
        loadingOlder={stream.loadingOlder}
        onLoadOlder={stream.loadOlder}
        search={term}
        emptyText={
          stream.lines.length === 0
            ? 'Henüz log yok. Çalıştırıcı (sync.py) bağlanınca başlangıç satırları, iş yaptıkça da her adımı burada akar.'
            : 'Bu filtrelere uyan satır yok.'
        }
        className="h-[68vh] min-h-96"
      />
      <p className="text-xs text-fg-muted">
        {shown.length.toLocaleString('tr-TR')} satır gösteriliyor
        {stream.error ? ' · bağlantı sorunu, yeniden deneniyor' : ''} · Loglar 30 gün saklanır; aynı satırlar makinedeki logs/ klasöründe de
        (sync.log, main.log, examiner.log) durur.
      </p>
    </div>
  );
}
