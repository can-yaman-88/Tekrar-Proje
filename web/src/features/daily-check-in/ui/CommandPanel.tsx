import { TerminalSquare } from 'lucide-react';
import { COMMANDS } from '../domain/examples';

export interface CommandPanelProps {
  disabled: boolean;
  onPick: (command: string) => void;
}

/** Shown while the message starts with "/": what is sent, and what can be asked. */
export function CommandPanel({ disabled, onPick }: CommandPanelProps) {
  return (
    <section aria-label="Komut modu" className="space-y-2.5 rounded-xl border border-primary/30 bg-primary-muted/50 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-primary">
        <TerminalSquare className="size-4" aria-hidden />
        Komut modu
      </p>
      <p className="text-[13px] text-fg-muted">
        Tüm durumun gönderilir: her konunun döngüde nerede olduğu, bekleyen adımlar, önümüzdeki 14 günün dolu ve boş
        dakikaları, ders günlerin ve sınavların. İsteğin buna göre yerine getirilir; komutta yazdıkların ilerleme olarak
        işlenmez. Sonucu beğenmezsen Geçmiş → Değerlendirmeler’den geri alabilirsin.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {COMMANDS.map((command) => (
          <button
            key={command}
            type="button"
            disabled={disabled}
            onClick={() => onPick(command)}
            className="rounded-full border border-border bg-surface px-3 py-1 text-[13px] text-fg hover:border-primary disabled:opacity-50"
          >
            {command}
          </button>
        ))}
      </div>
    </section>
  );
}
