import { agoLabel, diffBlocks, diffCounts, isActive, lineDiff, type PromptJob, usageLabel, useCancelJob, useQueuePrompt } from '@entities/automation';
import { cn } from '@shared/lib/cn';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, Button, Callout, Card, CardHeader, Dialog, Spinner, TextArea } from '@shared/ui';
import { GitCompareArrows, RotateCcw, Save, Sparkles, Undo2, WandSparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNow } from '../model/useNow';
import type { PromptEditor } from '../model/usePromptEditor';

/** The desktop app's "Önerilen sistem promptu değişiklikleri", coloured line by line. */
export function PromptDiffDialog({
  open,
  before,
  after,
  onClose,
  onApply,
  applying,
}: {
  open: boolean;
  before: string;
  after: string;
  onClose: () => void;
  onApply: () => void;
  applying: boolean;
}) {
  const lines = useMemo(() => lineDiff(before, after), [before, after]);
  const blocks = useMemo(() => diffBlocks(lines, 2), [lines]);
  const { added, removed } = diffCounts(lines);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Önerilen sistem promptu değişiklikleri"
      description={
        <>
          <strong className="text-success">+{added}</strong> satır eklenecek, <strong className="text-danger">-{removed}</strong> satır çıkarılacak.
          Uygularsan prompt kaydedilir ve sonraki sınavlarda kullanılır.
        </>
      }
      size="xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={Save} loading={applying} onClick={onApply} data-autofocus>
            Uygula ve kaydet
          </Button>
        </>
      }
    >
      <div className="max-h-[60vh] overflow-auto rounded-lg bg-[#1e1f22] py-2 font-mono text-[12.5px] leading-[1.6] text-[#d7dae0]">
        {blocks.map((block, index) =>
          block.kind === 'skipped' ? (
            <div key={index} className="my-1 px-3 text-[11px] text-[#7f848e] select-none">
              ⋯ {block.count} satır değişmedi
            </div>
          ) : (
            block.lines.map((line, at) => (
              <div
                key={`${index}-${at}`}
                className={cn(
                  'flex gap-2 px-3 whitespace-pre-wrap',
                  line.kind === 'add' && 'bg-[#7fd18b]/12 text-[#a8e3b1]',
                  line.kind === 'remove' && 'bg-[#ef6b73]/12 text-[#f4a0a6]',
                )}
              >
                <span className="w-3 shrink-0 text-[#7f848e] select-none">{line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}</span>
                <span className="min-w-0 break-words">{line.text || ' '}</span>
              </div>
            ))
          ),
        )}
      </div>
    </Dialog>
  );
}

export interface PromptTabProps {
  editor: PromptEditor;
  jobs: readonly PromptJob[];
  waitReason: string | null;
  onShowDiff: (job: PromptJob) => void;
}

/**
 * "Sistem promptu": the prompt every exam is written with — edited by hand,
 * or by telling the AI what is missing and approving the difference it
 * proposes. Kept on the site, so every machine uses the same one.
 */
export function PromptTab({ editor, jobs, waitReason, onShowDiff }: PromptTabProps) {
  const [request, setRequest] = useState('');
  const queue = useQueuePrompt();
  const cancel = useCancelJob();
  const pending = jobs.find(isActive);
  const recent = jobs.slice(0, 6);
  const noDefault = editor.defaultPrompt === null;
  const now = useNow(Boolean(pending), 15_000);

  const ask = () => {
    if (!request.trim()) {
      showToast('Önce promptta neyi eksik bulduğunu ve nasıl değişmesini istediğini yaz.', 'danger');
      return;
    }
    if (!editor.text.trim()) {
      showToast('Düzenlenecek bir prompt yok: önce çalıştırıcı bağlanınca varsayılan prompt gelir.', 'danger');
      return;
    }
    queue.mutate(
      { current: editor.text, request: request.trim() },
      {
        onSuccess: () => showToast('Öneri hazırlanıyor; bitince farkını gösteririm.'),
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  const loadDefault = async () => {
    const confirmed = await confirmAction({
      title: 'Varsayılana dön',
      message: 'Varsayılan sistem promptu editöre yüklensin mi? Kaydettiğinde özel prompt silinir ve varsayılan kullanılır.',
      confirmLabel: 'Yükle',
    });
    if (confirmed) editor.loadDefault();
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <Card className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3">
          <p className="text-sm text-fg-muted">
            Sınavlarda kullanılan: <strong className="font-semibold text-fg">{editor.custom ? 'özel prompt' : 'varsayılan prompt'}</strong>
            {editor.dirty ? <span className="ml-1.5 font-semibold text-warning">· kaydedilmemiş değişiklik var</span> : null}
          </p>
          <span className="text-xs text-fg-subtle tabular-nums">{editor.text.length.toLocaleString('tr-TR')} karakter</span>
        </div>
        <div className="px-5">
          {noDefault && !editor.custom ? (
            <Callout tone="info" className="mb-3">
              Varsayılan prompt (examiner_5.py’deki) çalıştırıcı ilk kez bağlandığında burada görünür. İstersen kendi promptunu şimdiden yazıp
              kaydedebilirsin.
            </Callout>
          ) : null}
          <textarea
            value={editor.text}
            onChange={(event) => editor.setText(event.target.value)}
            readOnly={Boolean(pending)}
            spellCheck={false}
            aria-label="Sistem promptu"
            className={cn(
              'h-[58vh] min-h-80 w-full resize-y rounded-lg border border-border bg-surface px-3.5 py-3 font-mono text-[12.5px] leading-relaxed text-fg shadow-soft',
              'focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none',
              pending && 'opacity-70',
            )}
          />
          {pending ? (
            <p className="mt-1.5 text-xs text-fg-muted">AI önerisi hazırlanırken editör kilitli: öneri bu metin üzerinden yapılıyor.</p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2 p-5">
          <Button icon={Save} disabled={!editor.dirty} loading={editor.saving} onClick={() => void editor.save()}>
            Kaydet
          </Button>
          <Button variant="secondary" icon={Undo2} disabled={!editor.dirty} onClick={editor.revert}>
            Değişiklikleri geri al
          </Button>
          <Button variant="ghost" icon={RotateCcw} disabled={noDefault || editor.isDefaultText} onClick={() => void loadDefault()}>
            Varsayılana dön
          </Button>
        </div>
      </Card>

      <div className="min-w-0 space-y-4">
        <Card>
          <CardHeader icon={WandSparkles} title="AI ile değiştir" description="Promptta neyi eksik buluyorsun, nasıl değişmesini istiyorsun?" />
          <div className="space-y-3 px-5 pb-5">
            <TextArea
              label="İstenen değişiklik"
              hideLabel
              rows={4}
              maxLength={4000}
              value={request}
              onChange={(event) => setRequest(event.target.value)}
              placeholder="Örn: Cevap anahtarında her adımda birim analizi de yapılsın. Zor sorulardan biri tablo/diyagram okuma gerektirsin."
            />
            {pending ? (
              <div className="flex items-center gap-3 rounded-lg border border-primary/25 bg-primary-muted/50 px-3 py-2.5 text-[13px] text-fg">
                <Spinner className="size-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1">
                  {pending.status === 'queued'
                    ? (waitReason ?? 'Sırada: çalıştırıcı birazdan alacak.')
                    : (pending.progress?.label ?? 'Öneri hazırlanıyor…')}
                </span>
                <Button size="sm" variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate(pending.id)}>
                  İptal
                </Button>
              </div>
            ) : null}
            <div className="flex items-center gap-3">
              <Button icon={Sparkles} loading={queue.isPending} disabled={Boolean(pending)} onClick={ask}>
                Öneri oluştur
              </Button>
              <p className="text-xs text-fg-muted">AI, editördeki promptu isteğine göre düzenler; farkları görüp onaylarsan kaydedilir.</p>
            </div>
          </div>
        </Card>

        {recent.length > 0 ? (
          <Card>
            <CardHeader title="Son öneriler" />
            <ul className="divide-y divide-border border-t border-border">
              {recent.map((job) => (
                <li key={job.id} className="flex items-center gap-3 px-5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] text-fg" title={job.input?.request}>
                      {job.input?.request ?? job.title}
                    </p>
                    <p className="text-xs text-fg-muted">
                      {agoLabel(Math.max(0, (now - Date.parse(job.createdAt)) / 1000))}
                      {job.status === 'done' && job.result ? ` · +${job.result.added} / -${job.result.removed} satır` : ''}
                      {job.status === 'done' && job.result?.usage ? ` · ${usageLabel(job.result.usage)}` : ''}
                      {job.status === 'failed' && job.error ? ` · ${job.error}` : ''}
                    </p>
                  </div>
                  {job.status === 'done' && job.result ? (
                    <Button size="sm" variant="ghost" icon={GitCompareArrows} onClick={() => onShowDiff(job)}>
                      Farkı gör
                    </Button>
                  ) : (
                    <Badge tone={job.status === 'failed' ? 'danger' : job.status === 'canceled' ? 'neutral' : 'primary'}>
                      {job.status === 'failed' ? 'Başarısız' : job.status === 'canceled' ? 'İptal' : 'Hazırlanıyor'}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
