import type { AssistantUsage } from '@contracts/assistant.contract';
import type { ReasoningEffort } from '@domain/reasoning-effort';
import { useModelCatalogue } from '@entities/assistant';
import { useProfile } from '@entities/profile';
import { EffortSlider, effortView, stepLabel } from '@features/llm-model';
import { cn } from '@shared/lib/cn';
import { IconButton, Spinner } from '@shared/ui';
import { taskPath } from '@shared/config';
import { Brain, ChevronDown, Cpu, Gauge, Lightbulb, ListTodo, PanelLeft, PanelRight, PanelRightClose, Search, Timer, Zap } from 'lucide-react';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';

const HANDLE_LABEL = { D: 'Ders', K: 'Konu', T: 'Görev', H: 'Hata', S: 'Sınav', F: 'Dosya' } as const;

/** Picks this conversation's model from the structured-output catalogue, searchable. */
function ModelPicker({ value, onChange }: { value: string | null; onChange: (model: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const catalogue = useModelCatalogue();
  const profile = useProfile();
  const fallback = profile.data?.llmModel ?? catalogue.data?.defaultModel ?? null;
  const effective = value ?? fallback;

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const models = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('tr');
    const all = catalogue.data?.models ?? [];
    return (term ? all.filter((model) => `${model.id} ${model.name}`.toLocaleLowerCase('tr').includes(term)) : all).slice(0, 60);
  }, [catalogue.data, search]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="inline-flex h-8 max-w-56 min-w-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium whitespace-nowrap text-fg hover:border-border-strong"
        title="Bu sohbetin modeli"
      >
        <Cpu className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="truncate">{effective ? effective.split('/').pop() : 'Model'}</span>
        {value ? null : <span className="hidden text-fg-subtle @3xl:inline">· varsayılan</span>}
        <ChevronDown className="size-3 shrink-0 text-fg-subtle" aria-hidden />
      </button>
      {open ? (
        <div className="absolute top-full left-0 z-40 mt-1.5 w-80 animate-slide-up overflow-hidden rounded-xl border border-border bg-surface shadow-raised">
          <div className="border-b border-border p-2">
            <label className="relative block">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-subtle" aria-hidden />
              <input
                autoFocus
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={`${catalogue.data?.models.length ?? 0} model içinde ara`}
                className="h-8 w-full rounded-lg border border-border bg-surface pr-2 pl-8 text-sm text-fg outline-none focus:border-primary"
              />
            </label>
          </div>
          <ul className="max-h-80 overflow-y-auto p-1">
            <li>
              <button
                type="button"
                onClick={() => {
                  onChange(null);
                  setOpen(false);
                }}
                className={cn('w-full rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-surface-hover', value === null && 'bg-primary-muted')}
              >
                Varsayılan <span className="text-xs text-fg-muted">({fallback ?? 'sunucunun'})</span>
              </button>
            </li>
            {catalogue.isPending ? (
              <li className="flex items-center gap-2 px-2.5 py-2 text-sm text-fg-muted">
                <Spinner className="size-4" /> Modeller okunuyor…
              </li>
            ) : catalogue.isError ? (
              <li className="px-2.5 py-2 text-sm text-danger">Model listesi alınamadı.</li>
            ) : (
              models.map((model) => (
                <li key={model.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(model.id);
                      setOpen(false);
                    }}
                    className={cn('w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-surface-hover', value === model.id && 'bg-primary-muted')}
                  >
                    <span className="block truncate text-sm text-fg">{model.name}</span>
                    <span className="block truncate font-mono text-[11px] text-fg-subtle">{model.id}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Closes a popover on a press outside it. */
function useOutsidePress(open: boolean, ref: RefObject<HTMLDivElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, ref, close]);
}

/**
 * "Düşünme seviyesi" beside the model: a pill that says the level, and a
 * slider under it — only the levels the conversation's model takes. null
 * follows Settings; a model that does not think (or decides by itself)
 * says so instead of offering a slider.
 */
function EffortPicker({
  model,
  value,
  onChange,
}: {
  model: string | null;
  value: ReasoningEffort | null;
  onChange: (effort: ReasoningEffort | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const catalogue = useModelCatalogue();
  const profile = useProfile();
  const close = useCallback(() => setOpen(false), []);
  useOutsidePress(open, ref, close);

  const effective = model ?? profile.data?.llmModel ?? catalogue.data?.defaultModel ?? null;
  const entry = catalogue.data?.models.find((row) => row.id === effective);
  const view = effortView(entry, value, profile.data?.llmEffort ?? null);
  const loading = catalogue.isPending || profile.isPending;
  const pill = loading ? '…' : view.shown === null ? 'Otomatik' : stepLabel(view, view.shown);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium whitespace-nowrap text-fg hover:border-border-strong"
        title="Bu sohbette modelin ne kadar düşüneceği"
      >
        <Lightbulb className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="hidden text-fg-muted @2xl:inline">Düşünme:</span>
        <span>{pill}</span>
        {value === null && view.shown !== null ? (
          <span className="hidden text-fg-subtle @3xl:inline">· {view.source === 'inherited' ? 'ayarlar' : 'varsayılan'}</span>
        ) : null}
        <ChevronDown className="size-3 shrink-0 text-fg-subtle" aria-hidden />
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Düşünme seviyesi"
          className="absolute top-full left-0 z-40 mt-1.5 w-96 max-w-[calc(100vw-2rem)] animate-slide-up rounded-xl border border-border bg-surface p-4 shadow-raised"
        >
          {loading ? (
            <p className="flex items-center gap-2 text-sm text-fg-muted">
              <Spinner className="size-4" /> Modelin seviyeleri okunuyor…
            </p>
          ) : (
            <>
              <EffortSlider view={view} onChange={onChange} resetLabel="Ayarlar’daki seviyeye dön" />
              <p className="mt-2.5 border-t border-border pt-2 text-[11px] text-fg-subtle">
                Yalnızca bu sohbet için. Varsayılanı Ayarlar → Yapay zekâ modeli bölümünden değiştirebilirsin.
              </p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The bar above the conversation: the model, how much of the student the last
 * answer saw (handles by kind; "durum yok" when the state was not sent), how
 * full its prompt was against the 60 000 character guard, how fast the model
 * wrote, and how many server workers a long answer took.
 */
export function TelemetryBar({
  title,
  usage,
  model,
  onModelChange,
  effort,
  onEffortChange,
  canvasOpen,
  onToggleCanvas,
  onOpenMemory,
  onToggleThreads,
  task = null,
}: {
  title: string;
  /** The task this conversation was opened from: one click back to it. */
  task?: { id: string; title: string } | null;
  usage: AssistantUsage | null;
  model: string | null;
  onModelChange: (model: string | null) => void;
  /** The conversation's own thinking level; null follows Settings. */
  effort: ReasoningEffort | null;
  onEffortChange: (effort: ReasoningEffort | null) => void;
  canvasOpen: boolean;
  onToggleCanvas: () => void;
  onOpenMemory: () => void;
  onToggleThreads: () => void;
}) {
  const fill = usage ? usage.promptChars / usage.promptLimit : 0;
  return (
    <header className="relative z-20 flex items-center gap-x-3 border-b border-border bg-surface/80 px-3 py-2 backdrop-blur">
      {/* Narrow screens: the list is a drawer. Wide ones have its rail or the list itself. */}
      <IconButton icon={PanelLeft} size="sm" label="Sohbet listesi" onClick={onToggleThreads} className="lg:hidden" />
      <h1 className="min-w-0 max-w-[40%] truncate text-sm font-semibold text-fg">{title}</h1>
      {task ? (
        <Link
          to={taskPath(task.id)}
          title={`Görev: ${task.title}`}
          className="inline-flex h-7 max-w-48 min-w-0 shrink items-center gap-1.5 rounded-lg bg-primary-muted px-2 text-xs font-medium text-primary hover:underline"
        >
          <ListTodo className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{task.title}</span>
        </Link>
      ) : null}
      <ModelPicker value={model} onChange={onModelChange} />
      <EffortPicker model={model} value={effort} onChange={onEffortChange} />
      {usage ? (
        <div className="hidden items-center gap-3 text-[11px] text-fg-muted @3xl:flex" aria-label="Son cevabın telemetrisi">
          <span className="inline-flex items-center gap-1" title="Bağlamdaki kısa tutamaçlar">
            {(['D', 'K', 'T', 'H'] as const).map((key) => (
              <span key={key} title={`${HANDLE_LABEL[key]}: ${usage.handles[key]}`} className="rounded bg-surface-muted px-1.5 py-0.5 tabular-nums">
                <span className="font-semibold text-fg">{key}</span> {usage.handles[key]}
              </span>
            ))}
          </span>
          <span className="inline-flex items-center gap-1.5" title={`İstem ${usage.promptChars.toLocaleString('tr-TR')} / ${usage.promptLimit.toLocaleString('tr-TR')} karakter`}>
            <Gauge className="size-3.5" aria-hidden />
            <span className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-muted">
              <span className={cn('block h-full rounded-full', fill > 0.9 ? 'bg-danger' : fill > 0.7 ? 'bg-warning' : 'bg-primary')} style={{ width: `${Math.round(fill * 100)}%` }} />
            </span>
            <span className="tabular-nums">%{Math.round(fill * 100)}</span>
          </span>
          {usage.tokensPerSecond ? (
            <span className="inline-flex items-center gap-1 tabular-nums" title="Üretim hızı">
              <Zap className="size-3.5" aria-hidden /> {Math.round(usage.tokensPerSecond)} tok/sn
            </span>
          ) : null}
          <span className="tabular-nums" title="Model çağrısı">
            {usage.steps} adım
          </span>
          {usage.workers !== undefined && usage.workers > 1 ? (
            <span className="inline-flex items-center gap-1 tabular-nums" title={`Cevap ${usage.workers} sunucu adımında yazıldı: süre ${usage.workers - 1} kez yenilendi.`}>
              <Timer className="size-3.5" aria-hidden /> {usage.workers} sunucu adımı
            </span>
          ) : null}
          {usage.stateSent === false ? (
            <span className="rounded bg-surface-muted px-1.5 py-0.5" title="Son cevapta durum (dersler, görevler, sınavlar…) gönderilmedi.">
              durum yok
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="ml-auto flex items-center gap-1">
        <IconButton icon={Brain} size="sm" label="Hafıza ve kalıcı kurallar" onClick={onOpenMemory} />
        <IconButton icon={canvasOpen ? PanelRightClose : PanelRight} size="sm" label={canvasOpen ? 'Tuvali kapat' : 'Çalışma tuvalini aç'} active={canvasOpen} onClick={onToggleCanvas} />
      </div>
    </header>
  );
}
