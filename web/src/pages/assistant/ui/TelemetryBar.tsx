import type { AssistantUsage } from '@contracts/assistant.contract';
import type { ReasoningEffort } from '@domain/reasoning-effort';
import { useModelCatalogue } from '@entities/assistant';
import { useProfile } from '@entities/profile';
import { EffortPicker, ModelPicker } from '@features/llm-model';
import { cn } from '@shared/lib/cn';
import { IconButton } from '@shared/ui';
import { taskPath } from '@shared/config';
import { Brain, Gauge, ListTodo, PanelLeft, PanelRight, PanelRightClose, Timer, Zap } from 'lucide-react';
import { Link } from 'react-router';

const HANDLE_LABEL = { D: 'Ders', K: 'Konu', T: 'Görev', H: 'Hata', S: 'Sınav', F: 'Dosya' } as const;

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
  const catalogue = useModelCatalogue();
  const profile = useProfile();
  const fallback = profile.data?.llmModel ?? catalogue.data?.defaultModel ?? null;
  return (
    <header className="relative z-20 flex items-center gap-x-3 border-b border-border bg-surface/80 px-3 py-2 backdrop-blur">
      {/* Narrow screens: the list is a drawer. Wide ones have its rail or the list itself. */}
      <IconButton icon={PanelLeft} size="sm" label="Sohbet listesi" onClick={onToggleThreads} className="lg:hidden" />
      <h1 className="min-w-0 max-w-[40%] truncate text-sm font-semibold text-fg">{title}</h1>
      {task ? (
        <Link
          to={taskPath(task.id)}
          title={`Görev: ${task.title}`}
          className="inline-flex h-7 max-w-48 min-w-0 shrink items-center gap-2 rounded-lg bg-primary-muted px-2 text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
        >
          <ListTodo className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{task.title}</span>
        </Link>
      ) : null}
      <ModelPicker value={model} onChange={onModelChange} fallback={fallback} />
      <EffortPicker
        model={model ?? fallback}
        value={effort}
        onChange={onEffortChange}
        inherited={profile.data?.llmEffort ?? null}
        inheritedLoading={profile.isPending}
        resetLabel="Ayarlar’daki seviyeye dön"
        note="Yalnızca bu sohbet için. Varsayılanı Ayarlar → Gelişmiş → Yapay zekâ modeli bölümünden değiştirebilirsin."
      />
      {usage ? (
        <div className="hidden items-center gap-3 text-xs text-fg-muted @3xl:flex" aria-label="Son cevabın telemetrisi">
          <span className="inline-flex items-center gap-1" title="Bağlamdaki kısa tutamaçlar">
            {(['D', 'K', 'T', 'H'] as const).map((key) => (
              <span key={key} title={`${HANDLE_LABEL[key]}: ${usage.handles[key]}`} className="rounded bg-surface-muted px-2 py-0.5 tabular-nums">
                <span className="font-semibold text-fg">{key}</span> {usage.handles[key]}
              </span>
            ))}
          </span>
          <span className="inline-flex items-center gap-2" title={`İstem ${usage.promptChars.toLocaleString('tr-TR')} / ${usage.promptLimit.toLocaleString('tr-TR')} karakter`}>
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
            <span className="rounded bg-surface-muted px-2 py-0.5" title="Son cevapta durum (dersler, görevler, sınavlar…) gönderilmedi.">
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
