import { Badge, Button, Callout, Card, CardHeader, Skeleton, TextField } from '@shared/ui';
import { Bot } from 'lucide-react';
import { EFFORT_LABEL } from '../model/effort';
import type { LlmModelController } from '../model/useLlmModelSettings';
import { EffortSlider } from './EffortSlider';

const priceLabel = (perMillion: number | null, isFree: boolean): string =>
  isFree ? 'ücretsiz' : perMillion === null ? '' : `$${perMillion}/M token`;

export function LlmModelCard({ settings }: { settings: LlmModelController }) {
  return (
    <Card>
      <CardHeader
        icon={Bot}
        title="Yapay zekâ modeli"
        description="Değerlendirme, izlence okuma, haftalık plan ve asistan bu modelle ve bu düşünme seviyesiyle çalışır. Anahtar sunucuda kalır; burada yalnızca model ve seviye seçilir."
      />
      <div className="space-y-3 px-5 pb-5">
        {settings.error ? (
          <Callout
            tone="danger"
            title="Model listesi alınamadı"
            actions={
              <Button variant="secondary" size="sm" onClick={settings.retry}>
                Tekrar dene
              </Button>
            }
          >
            <p>{settings.error.message}</p>
          </Callout>
        ) : (
          <>
            <div className="space-y-0.5 rounded-lg bg-surface-muted p-3">
              <p className="text-[13px] text-fg-muted">Şu an kullanılan</p>
              {settings.isLoading ? (
                <Skeleton className="h-6 w-48" />
              ) : (
                <p className="text-[15px] font-semibold text-fg">{settings.effectiveModel ?? '—'}</p>
              )}
              <p className="text-[13px] text-fg-muted">
                {settings.selected === null
                  ? 'Proje varsayılanı'
                  : `Senin seçimin · varsayılan: ${settings.defaultModel ?? '—'}`}
              </p>
            </div>

            {settings.isLoading ? null : settings.effort.ready ? (
              <div className="rounded-lg border border-border p-3">
                <EffortSlider
                  view={settings.effort.view}
                  onChange={settings.effort.onChange}
                  resetLabel="Modelin varsayılanına dön"
                  disabled={settings.effort.saving}
                />
                <p className="mt-2 text-xs text-fg-subtle">
                  Model değişince seviye korunur; yeni model o seviyeyi almıyorsa en yakını kullanılır. Asistanda her sohbetin kendi seviyesi
                  olabilir.
                </p>
              </div>
            ) : null}

            {settings.testResult ? (
              <Callout tone={settings.testResult.ok ? (settings.testResult.effortIgnored ? 'warning' : 'info') : 'danger'}>
                <p>
                  {settings.testResult.model}
                  {settings.testResult.effort ? ` (${EFFORT_LABEL[settings.testResult.effort]})` : ''}: {settings.testResult.message} (
                  {settings.testResult.ms} ms)
                </p>
              </Callout>
            ) : null}

            <TextField
              label={`Model ara${settings.totalModels > 0 ? ` (${settings.totalModels} uygun model)` : ''}`}
              placeholder="gemini, gpt, claude…"
              autoComplete="off"
              value={settings.search}
              onChange={(event) => settings.onSearch(event.target.value)}
            />
            {settings.search.trim() && settings.matchingModels > 0 ? (
              <p className="text-[13px] text-fg-muted">{settings.matchingModels} model eşleşti</p>
            ) : null}

            {settings.isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : settings.models.length === 0 ? (
              <p className="text-sm text-fg-muted">Eşleşen model yok.</p>
            ) : (
              <ul className="max-h-96 space-y-1.5 overflow-y-auto pr-1">
                {settings.models.map((model) => {
                  const isSelected = model.id === settings.selected;
                  const price = priceLabel(model.promptPricePerMillion, model.isFree);
                  return (
                    <li key={model.id}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={settings.isSaving}
                        onClick={() => settings.onSelect(model.id)}
                        className={
                          isSelected
                            ? 'flex w-full items-center gap-3 rounded-lg border border-primary bg-primary-muted p-3 text-left'
                            : 'flex w-full items-center gap-3 rounded-lg border border-border bg-surface p-3 text-left hover:border-border-strong'
                        }
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-fg">{model.name}</span>
                          <span className="block truncate text-[13px] text-fg-muted">
                            {model.id}
                            {price ? ` · ${price}` : ''}
                          </span>
                        </span>
                        {isSelected ? (
                          <Badge tone="primary">seçili</Badge>
                        ) : model.isFree ? (
                          <Badge tone="success">ücretsiz</Badge>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {settings.hiddenModels > 0 ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" size="sm" onClick={settings.onShowMore}>
                  Daha fazla göster ({settings.hiddenModels} kaldı)
                </Button>
                <Button variant="ghost" size="sm" onClick={settings.onShowAll}>
                  Tümünü göster
                </Button>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                loading={settings.isTesting}
                disabled={settings.effectiveModel === null}
                onClick={() => settings.effectiveModel && settings.onTest(settings.effectiveModel)}
              >
                {settings.isTesting ? 'Deneniyor…' : 'Seçili modeli dene'}
              </Button>
              {settings.selected ? (
                <Button variant="ghost" loading={settings.isSaving} onClick={() => settings.onSelect(null)}>
                  Varsayılana dön
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
