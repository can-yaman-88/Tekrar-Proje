import { NOTE_REVIEW_VERDICT_LABEL, type NoteReviewItem, type NoteReviewResponse, type NoteReviewVerdict } from '@contracts/note-coach.contract';
import { applyReview, DiffView, type Note, useNoteReview } from '@entities/note';
import { cn } from '@shared/lib/cn';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Badge, type BadgeTone, Button, Callout, Dialog, Spinner, TextField } from '@shared/ui';
import { MathText } from '@shared/ui/markdown';
import { Check, Eye, SearchCheck, Undo2 } from 'lucide-react';
import { useMemo, useState } from 'react';

export interface NoteReviewDialogProps {
  open: boolean;
  onClose: () => void;
  note: Note;
  /** The note's text as it reads now (the editor's, while writing). */
  body: string;
  /** Writes the accepted changes; the database keeps the note as it stood as a version. */
  onApply: (next: string) => Promise<void>;
}

const TONE: Record<NoteReviewVerdict, BadgeTone> = { wrong: 'danger', missing: 'warning', unclear: 'primary' };

/** One remark: why, and the change it proposes as a diff of the block. */
function Remark({ item, accepted, onToggle }: { item: NoteReviewItem; accepted: boolean; onToggle: () => void }) {
  const after = item.suggestion === null ? null : item.verdict === 'missing' ? `${item.block.text}\n\n${item.suggestion.trim()}` : item.suggestion.trim();
  return (
    <li className={cn('rounded-xl border p-3 transition-colors', accepted ? 'border-primary/50 bg-primary-muted/20' : 'border-border bg-surface')}>
      <div className="mb-2 flex items-start gap-2">
        <Badge tone={TONE[item.verdict]}>{NOTE_REVIEW_VERDICT_LABEL[item.verdict]}</Badge>
        <p className="min-w-0 flex-1 text-sm text-fg">
          <MathText>{item.comment}</MathText>
        </p>
      </div>
      {after === null ? (
        <p className="text-xs text-fg-muted">Önerilen bir yazım yok; bu bölümü kendin gözden geçir.</p>
      ) : (
        <>
          <DiffView before={item.block.text} after={after} context={3} className="max-h-72 overflow-y-auto" />
          <div className="mt-2 flex justify-end">
            <Button size="sm" variant={accepted ? 'primary' : 'secondary'} icon={accepted ? Check : undefined} onClick={onToggle}>
              {accepted ? 'Uygulanacak' : 'Bunu uygula'}
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

/**
 * "Feynman kontrolcüsü": the note read block by block like a careful teacher
 * would — what is wrong, missing or unclear — each proposal shown as a change
 * in the note; the ones the student accepts are written in one go, and the
 * note as it stood stays in "Sürümler".
 */
export function NoteReviewDialog({ open, onClose, note, body, onApply }: NoteReviewDialogProps) {
  const review = useNoteReview();
  const [focus, setFocus] = useState('');
  const [result, setResult] = useState<NoteReviewResponse | null>(null);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = () => {
    setResult(null);
    setAccepted(new Set());
    setPreview(false);
    review.mutate(
      { noteId: note.id, focus: focus.trim() || null },
      {
        onSuccess: (response) => {
          setResult(response);
          setAccepted(new Set(response.items.filter((item) => item.suggestion !== null && item.verdict === 'wrong').map((item) => item.id)));
        },
        onError: (error) => showToast(describeError(error).message, 'danger'),
      },
    );
  };

  const chosen = useMemo(() => (result?.items ?? []).filter((item) => accepted.has(item.id)), [accepted, result]);
  const outcome = useMemo(() => applyReview(body, chosen), [body, chosen]);

  const apply = async () => {
    if (outcome.applied.length === 0) return;
    setBusy(true);
    try {
      await onApply(outcome.body);
      showToast(
        `${outcome.applied.length} düzeltme uygulandı${outcome.skipped.length ? `; ${outcome.skipped.length} bölüm değiştiği için atlandı` : ''}. Önceki hal "Sürümler"de.`,
        'success',
      );
      onClose();
    } catch (error) {
      showToast(describeError(error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const unsaved = body !== note.body;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="Feynman kontrolcüsü"
      description="Not blok blok okunur: yanlış, eksik ya da belirsiz yerler, her biri en küçük değişiklikle önerilir. Yalnızca onayladıkların yazılır; notun önceki hali sürüm olarak kalır."
      footer={
        result && result.items.some((item) => item.suggestion !== null) ? (
          <>
            {outcome.skipped.length > 0 ? <span className="mr-auto text-xs text-warning">{outcome.skipped.length} öneri, bölümü değiştiği için uygulanamaz.</span> : null}
            <Button variant="ghost" icon={preview ? Undo2 : Eye} onClick={() => setPreview((value) => !value)} disabled={chosen.length === 0}>
              {preview ? 'Önerilere dön' : 'Notun tamamında gör'}
            </Button>
            <Button icon={Check} onClick={() => void apply()} loading={busy} disabled={outcome.applied.length === 0}>
              Seçilenleri uygula ({outcome.applied.length})
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={onClose}>
            Kapat
          </Button>
        )
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            label="Özellikle neye bakılsın? (isteğe bağlı)"
            value={focus}
            onChange={(event) => setFocus(event.target.value.slice(0, 300))}
            placeholder="formüller, tanımlar, işaretler…"
            className="min-w-0 flex-1"
          />
          <Button icon={SearchCheck} onClick={run} loading={review.isPending}>
            {result ? 'Yeniden kontrol et' : 'Kontrol et'}
          </Button>
        </div>
        {unsaved ? <p className="text-xs text-fg-muted">Kontrol, notun sunucudaki son halini okur; az önce yazdıkların birkaç saniye içinde kaydedilir.</p> : null}

        {review.isPending ? (
          <div className="flex items-center gap-2 rounded-xl border border-border px-4 py-6 text-sm text-fg-muted">
            <Spinner /> Not okunuyor…
          </div>
        ) : null}

        {result && result.reason !== 'ok' ? (
          <Callout tone={result.reason === 'empty' ? 'info' : 'warning'} title={result.reason === 'empty' ? 'Kontrol edilecek bir şey yok' : 'Kontrol yapılamadı'}>
            {result.message ?? 'Model şu an cevap vermedi.'}
          </Callout>
        ) : null}

        {result && result.reason === 'ok' ? (
          <>
            {result.summary ? (
              <p className="rounded-xl bg-surface-muted px-4 py-3 text-sm text-fg">
                <MathText>{result.summary}</MathText>
              </p>
            ) : null}
            {result.blocksRead < result.blocks ? (
              <p className="text-xs text-warning">Not uzun: ilk {result.blocksRead} / {result.blocks} blok okundu.</p>
            ) : null}
            {result.items.length === 0 ? (
              <Callout tone="info" title="Bir sorun bulunmadı">
                Notta yanlış, eksik ya da belirsiz bir yer görülmedi.
              </Callout>
            ) : preview ? (
              <DiffView before={body} after={outcome.body} context={2} className="max-h-[60dvh] overflow-y-auto" />
            ) : (
              <ul className="space-y-3">
                {result.items.map((item) => (
                  <Remark
                    key={item.id}
                    item={item}
                    accepted={accepted.has(item.id)}
                    onToggle={() =>
                      setAccepted((current) => {
                        const next = new Set(current);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        return next;
                      })
                    }
                  />
                ))}
              </ul>
            )}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
