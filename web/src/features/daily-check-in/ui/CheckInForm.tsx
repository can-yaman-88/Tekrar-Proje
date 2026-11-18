import { formatLongDate } from '@shared/lib/date';
import { cn } from '@shared/lib/cn';
import { Button, Callout } from '@shared/ui';
import { BookOpenText, Moon, Send, TerminalSquare } from 'lucide-react';
import { useState } from 'react';
import { QUICK_PHRASES } from '../domain/examples';
import { DAY_ROLLOVER_HOUR } from '../domain/report-date';
import type { CheckinFormController } from '../model/useCheckinForm';
import { CheckinFilePicker } from './CheckinFilePicker';
import { CheckinGuide } from './CheckinGuide';
import { CommandPanel } from './CommandPanel';

const PLACEHOLDER =
  'örn. "30 kafes problemini bitirdim, iyiydi. Carnot setine başladım ama verim türetmesinde takıldım. Gauss\'a hiç bakamadım."';

const rollover = `${String(DAY_ROLLOVER_HOUR).padStart(2, '0')}:00`;

export function CheckInForm({ form }: { form: CheckinFormController }) {
  const [guideOpen, setGuideOpen] = useState(false);
  const busy = form.isSubmitting || form.isResuming;

  return (
    <form className="space-y-4" onSubmit={form.onSubmit} noValidate>
      {form.filedUnderYesterday ? (
        <Callout tone="info" title={`Saat ${rollover}'e kadar yazdığın rapor dünün raporudur`} role="status">
          <p className="flex items-center gap-1.5">
            <Moon className="size-3.5" aria-hidden />
            Bu rapor <strong className="font-semibold">{formatLongDate(form.reportDate)}</strong>{' '}
            gününe sayılacak; “bugün” dediğin şeyler o güne yazılır.
          </p>
        </Callout>
      ) : null}

      <div className="space-y-1.5">
        <label htmlFor="checkin-report" className="sr-only">
          Günün raporu
        </label>
        <textarea
          id="checkin-report"
          autoFocus
          rows={9}
          maxLength={form.maxLength}
          placeholder={PLACEHOLDER}
          readOnly={busy}
          aria-invalid={form.fieldError ? true : undefined}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void form.onSubmit();
            }
          }}
          className={cn(
            'w-full resize-y rounded-xl border bg-surface px-4 py-3 text-[15px] leading-relaxed text-fg shadow-soft',
            'placeholder:text-fg-subtle focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none',
            form.isCommand ? 'border-primary font-mono text-[14px]' : 'border-border focus-visible:border-primary',
            form.fieldError && 'border-danger',
          )}
          {...form.register('report')}
        />
        <div className="flex items-start justify-between gap-4 text-[13px]">
          <p className={form.fieldError ? 'text-danger' : 'text-fg-muted'}>
            {form.fieldError ??
              (form.isCommand
                ? 'Komut: ne istediğini yaz; hangi konuya hangi adımın, hangi güne konacağına durumuna bakılarak karar verilir.'
                : 'Neyi çözdüğünü, nerede takıldığını ve neye bakamadığını yaz. Birkaç gün ara verdiysen hepsini tek seferde anlat: “pazartesi…”, “dün…”. Bir istek için başa “/” koy.')}
          </p>
          <span className="shrink-0 text-fg-subtle tabular-nums">
            {form.charCount}/{form.maxLength}
          </span>
        </div>
      </div>

      {form.isCommand ? <CommandPanel disabled={busy} onPick={form.pickCommand} /> : null}

      <div className="flex flex-wrap items-center gap-1.5" aria-label="Hazır cümleler">
        {form.isCommand ? null : (
          <button
            type="button"
            disabled={busy}
            onClick={form.startCommand}
            title="Yazdığını komuta çevirir: tüm durumun gönderilir"
            className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-[13px] font-medium text-on-primary hover:bg-primary-hover disabled:opacity-50"
          >
            <TerminalSquare className="size-3.5" aria-hidden />/ Komut
          </button>
        )}
        {QUICK_PHRASES.map((phrase) => (
          <button
            key={phrase}
            type="button"
            disabled={busy}
            onClick={() => form.appendPhrase(phrase)}
            title="Cümleyi raporun sonuna ekler"
            className="rounded-full bg-primary-muted px-3 py-1 text-[13px] text-primary hover:bg-primary-muted/70 disabled:opacity-50"
          >
            {phrase}
          </button>
        ))}
        <Button type="button" size="sm" variant="ghost" icon={BookOpenText} onClick={() => setGuideOpen(true)} className="ml-auto">
          Neler yazabilirim?
        </Button>
      </div>

      <CheckinFilePicker files={form.files} disabled={busy} />

      {form.submitError ? (
        <Callout tone="danger" role="alert" title={form.submitError.title}>
          <p>{form.submitError.message} Yazdıkların kaydedildi; tekrar deneyebilirsin.</p>
        </Callout>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="text-xs text-fg-subtle">Ctrl + Enter ile gönder</span>
        <Button type="submit" size="lg" icon={Send} loading={busy}>
          {form.isResuming
            ? 'Önceki rapor kontrol ediliyor…'
            : form.isSubmitting
              ? 'Okunuyor…'
              : form.submitError
                ? 'Tekrar dene'
                : form.isCommand
                  ? 'Komutu çalıştır'
                  : 'Günümü değerlendir'}
        </Button>
      </div>

      <CheckinGuide
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onUse={(line) => {
          form.appendPhrase(line);
          setGuideOpen(false);
        }}
      />
    </form>
  );
}
