import { ASSISTANT_CAPABILITY_LABELS, type AssistantCapabilities, type AssistantCapability } from '@contracts/assistant.contract';
import { cn } from '@shared/lib/cn';
import { ClipboardList, FileText, Globe, Lock, type LucideIcon, Plug, Zap } from 'lucide-react';

const ORDER: AssistantCapability[] = ['write', 'web', 'files', 'mcp'];

const ICON: Record<AssistantCapability, { on: LucideIcon; off: LucideIcon }> = {
  write: { on: Zap, off: Lock },
  web: { on: Globe, off: Globe },
  files: { on: FileText, off: FileText },
  mcp: { on: Plug, off: Plug },
};

const HINT: Record<AssistantCapability, string> = {
  write: 'Açıkken asistan plan önizlemesi, değişiklik önerisi ve geri alınabilir değişiklik yapabilir.',
  web: 'Açıkken web ve akademik kaynaklarda arar, sayfa okur, derin araştırma yapar.',
  files: 'Açıkken çalışma kâğıdı, formül özeti, deneme ve tuvalde çözülen mini sınav hazırlar.',
  mcp: 'Açıkken Ayarlar\'dan bağladığın MCP araçlarını kullanabilir.',
};

const STATE_LABEL = { on: '📋 Durum gönderiliyor', off: '📋 Durum gönderilmiyor' } as const;
const STATE_HINT =
  'Açıkken derslerin, sınavların, günlerin, görevlerin, konuların ve hata defterin her mesajla modele gider — plan ve gidişat soruları için. ' +
  'Kapalıyken yalnızca andıkların (@, #), sorunun adını verdiği konular, hafıza ve dosyalar gider: istem küçülür, cevap hızlanır.';

const chipStyle = (on: boolean, tone: 'primary' | 'warning' = 'primary') =>
  cn(
    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-all',
    'disabled:pointer-events-none disabled:opacity-50',
    on
      ? tone === 'warning'
        ? 'border-warning/40 bg-warning-muted text-warning'
        : 'border-primary/40 bg-primary-muted text-primary'
      : 'border-border bg-surface text-fg-subtle hover:border-border-strong hover:text-fg-muted',
  );

/** The toggles under the composer: what the next answer may see and do. */
export function CapabilityBar({
  value,
  onChange,
  sendState,
  onSendStateChange,
  disabled = false,
}: {
  value: AssistantCapabilities;
  onChange: (value: AssistantCapabilities) => void;
  sendState: boolean;
  onSendStateChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  const stateLabel = sendState ? STATE_LABEL.on : STATE_LABEL.off;
  return (
    <div role="group" aria-label="Asistanın yetenekleri" className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        aria-pressed={sendState}
        disabled={disabled}
        title={`${stateLabel} — ${STATE_HINT}`}
        aria-label={stateLabel}
        onClick={() => onSendStateChange(!sendState)}
        className={chipStyle(sendState)}
      >
        <ClipboardList className="size-3.5" aria-hidden />
        <span className="hidden whitespace-nowrap @2xl:inline">{sendState ? 'Durum' : 'Durum yok'}</span>
      </button>
      <span className="mx-0.5 h-4 w-px shrink-0 bg-border" aria-hidden />
      {ORDER.map((capability) => {
        const on = value[capability];
        const Icon = on ? ICON[capability].on : ICON[capability].off;
        const label = on ? ASSISTANT_CAPABILITY_LABELS[capability].on : ASSISTANT_CAPABILITY_LABELS[capability].off;
        return (
          <button
            key={capability}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            title={`${label} — ${HINT[capability]}`}
            aria-label={label}
            onClick={() => onChange({ ...value, [capability]: !on })}
            className={chipStyle(on, capability === 'write' ? 'warning' : 'primary')}
          >
            <Icon className="size-3.5" aria-hidden />
            {/* Narrow boxes show the icons only; the hint names them. */}
            <span className="hidden whitespace-nowrap @2xl:inline">{label.replace(/^\S+\s/, '')}</span>
          </button>
        );
      })}
    </div>
  );
}
