import type { ReasoningEffort } from '@domain/reasoning-effort';
import { useModelCatalogue } from '@entities/assistant';
import { cn } from '@shared/lib/cn';
import { Spinner } from '@shared/ui';
import { ChevronDown, Cpu, Lightbulb, Search } from 'lucide-react';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { effortView, stepLabel } from '../model/effort';
import { EffortSlider } from './EffortSlider';

export interface ModelPickerProps {
  value: string | null;
  onChange: (model: string | null) => void;
  /** What "Varsayılan" means here: the model used when nothing is chosen. */
  fallback: string | null;
  /** Shown when `fallback` is unknown ("sunucunun", "çalıştırıcının"). */
  fallbackLabel?: string;
  title?: string;
}

/** A pill that picks a model from the catalogue, searchable; null is "Varsayılan". */
export function ModelPicker({ value, onChange, fallback, fallbackLabel = 'sunucunun', title = 'Bu sohbetin modeli' }: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const catalogue = useModelCatalogue();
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
        title={title}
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
                Varsayılan <span className="text-xs text-fg-muted">({fallback ?? fallbackLabel})</span>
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

export interface EffortPickerProps {
  /** The model that will answer (the chosen one, or the fallback). */
  model: string | null;
  value: ReasoningEffort | null;
  onChange: (effort: ReasoningEffort | null) => void;
  /** The level that applies when `value` is null (Settings' level); null: the model's own. */
  inherited: ReasoningEffort | null;
  /** Still reading what `inherited` comes from. */
  inheritedLoading?: boolean;
  resetLabel: string;
  note: string;
  title?: string;
}

/**
 * "Düşünme seviyesi" beside the model: a pill that says the level, and a
 * slider under it — only the levels the model takes. null follows
 * `inherited`; a model that does not think (or decides by itself) says so
 * instead of offering a slider.
 */
export function EffortPicker({
  model,
  value,
  onChange,
  inherited,
  inheritedLoading = false,
  resetLabel,
  note,
  title = 'Bu sohbette modelin ne kadar düşüneceği',
}: EffortPickerProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const catalogue = useModelCatalogue();
  const close = useCallback(() => setOpen(false), []);
  useOutsidePress(open, ref, close);

  const entry = catalogue.data?.models.find((row) => row.id === model);
  const view = effortView(entry, value, inherited);
  const loading = catalogue.isPending || inheritedLoading;
  const pill = loading ? '…' : view.shown === null ? 'Otomatik' : stepLabel(view, view.shown);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium whitespace-nowrap text-fg hover:border-border-strong"
        title={title}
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
              <EffortSlider view={view} onChange={onChange} resetLabel={resetLabel} />
              <p className="mt-2.5 border-t border-border pt-2 text-[11px] text-fg-subtle">{note}</p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
