import { MISTAKE_TAG_LABELS, type MistakeTag } from '@contracts/assistant.contract';
import { MISTAKE_BODY_MAX, MISTAKE_CONCEPT_MAX, MISTAKE_CORRECTION_MAX } from '@entities/topic-mistake';
import { OutsideAiButton } from '@entities/outside-ai';
import { useModuleOpen } from '@entities/profile';
import { assistantAskPath } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { confirmAction } from '@shared/lib/confirm';
import { Badge, Button, buttonStyles, IconButton, Menu, MenuItem, TextArea, TextField } from '@shared/ui';
import { prepareMathText } from '@domain/math-text';
import { hasMath, Markdown, MathText } from '@shared/ui/markdown';
import { Check, ChevronRight, CircleCheckBig, CircleHelp, Layers, MoreHorizontal, Paperclip, PencilLine, RotateCcw, Search, Sparkles, Trash2 } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { MistakeActions } from '../model/useMistakeActions';

/** A formula ($…$, \\(…\\)) is drawn; plain words stay plain. */
function EntryText({ text, className }: { text: string; className?: string }) {
  if (!hasMath(prepareMathText(text))) return <span className={cn('block whitespace-pre-line', className)}>{text}</span>;
  return (
    <Markdown compact className={className}>
      {text}
    </Markdown>
  );
}

export interface MistakeEntryModel {
  id: string;
  /** The entry's topic: its files sit there too. */
  topicId: string;
  body: string;
  concept: string | null;
  /** "Doğrusu": the right way, next to what went wrong; null until written. */
  correction: string | null;
  /**
   * Written by a check-in without saying what went wrong ("integralde
   * zorlandım"): reading it again fixes nothing, so the entry offers to find
   * the real mistake or to go.
   */
  vague: boolean;
  /** The label, when it says something the sentence does not. */
  chip: string | null;
  /** "28 Eyl · değerlendirmeden · Kafes sınavı" */
  meta: string;
  isResolved: boolean;
  /** "çözüldü: 30 Eyl" */
  resolvedLabel: string | null;
  /** Files kept on the entry. */
  fileCount: number;
  /** Structured error tags (C/M/S/T/A). */
  tags?: MistakeTag[];
  /** Number of recorded occurrences (shows ×N when > 1). */
  occurrences?: number;
  /** Number of times reopened after being resolved (shows "Geri döndü" when > 0). */
  reopenedCount?: number;
}

export interface MistakeEntryProps {
  entry: MistakeEntryModel;
  actions: MistakeActions;
  /**
   * The entry's files, drawn by the screen (the attachments feature) once the
   * entry is opened — so a closed entry asks the server for nothing.
   */
  files?: (entry: MistakeEntryModel) => ReactNode;
  /** Shown opened from the start. */
  defaultOpen?: boolean;
}

/**
 * One entry of the mistake book: the student's own sentence first, its label
 * as a chip, where it came from underneath. A click opens it — the whole
 * sentence, its files and "Düzenle"; "Çözdüm" is one click and can be taken
 * back from the toast; the `⋯` menu offers editing and deleting.
 */
export function MistakeEntry({ entry, actions, files, defaultOpen = false }: MistakeEntryProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(entry.body);
  const [concept, setConcept] = useState(entry.concept ?? '');
  const [correcting, setCorrecting] = useState(false);
  const [correction, setCorrection] = useState(entry.correction ?? '');
  const cardsOpen = useModuleOpen('cards');
  const busy = actions.busyId === entry.id;
  const panelId = useId();

  const startEditing = () => {
    setBody(entry.body);
    setConcept(entry.concept ?? '');
    setOpen(true);
    setEditing(true);
  };

  const handleDelete = async () => {
    const confirmed = await confirmAction({
      title: 'Silinsin mi?',
      message:
        entry.fileCount > 0
          ? 'Bu madde defterden tamamen kalkar; geri alınamaz. Ekleri silinmez, konunun dosyalarında kalır.'
          : 'Bu madde defterden tamamen kalkar; geri alınamaz.',
      confirmLabel: 'Sil',
      tone: 'danger',
    });
    if (confirmed) actions.remove(entry.id);
  };

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    if (actions.update(entry.id, body, concept.trim() === '' ? null : concept)) setEditing(false);
  };

  const startCorrecting = () => {
    setCorrection(entry.correction ?? '');
    setOpen(true);
    setCorrecting(true);
  };

  const onSaveCorrection = (event: FormEvent) => {
    event.preventDefault();
    actions.setCorrection(entry.id, correction);
    setCorrecting(false);
  };

  return (
    <div className={cn('group border-t border-border first:border-t-0', entry.isResolved && !open && 'opacity-70')}>
      {editing ? (
        <form onSubmit={onSave} className="space-y-3 py-4">
          <TextArea
            label="Ne oldu? (kendi cümlen)"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={MISTAKE_BODY_MAX}
            rows={3}
            autoFocus
          />
          <TextField
            label="Kısa etiket (isteğe bağlı)"
            value={concept}
            onChange={(event) => setConcept(event.target.value)}
            maxLength={MISTAKE_CONCEPT_MAX}
            placeholder="Örn. Birim çevirme"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm">
              Kaydet
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setBody(entry.body);
                setConcept(entry.concept ?? '');
                setEditing(false);
              }}
            >
              Vazgeç
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex items-start justify-between gap-3 py-3">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((value) => !value)}
            className="-mx-2 flex min-w-0 flex-1 items-start gap-2 rounded-lg px-2 py-0.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-primary"
          >
            <ChevronRight
              className={cn('mt-0.5 size-4 shrink-0 text-fg-muted transition-transform', open && 'rotate-90')}
              aria-hidden
            />
            <span className="min-w-0 flex-1 space-y-1">
              {entry.chip || (entry.tags && entry.tags.length > 0) || (entry.occurrences ?? 1) > 1 || (entry.reopenedCount ?? 0) > 0 ? (
                <span className="flex flex-wrap items-center gap-1">
                  {entry.chip ? <Badge tone="primary">{entry.chip}</Badge> : null}
                  {(entry.tags ?? []).map((tag) => (
                    <Badge key={tag} tone="neutral" title={`${tag}: ${MISTAKE_TAG_LABELS[tag]}`}>
                      {tag} · {MISTAKE_TAG_LABELS[tag]}
                    </Badge>
                  ))}
                  {(entry.occurrences ?? 1) > 1 ? (
                    <Badge tone="warning" title={`${entry.occurrences} kez tekrar etti`}>
                      ×{entry.occurrences}
                    </Badge>
                  ) : null}
                  {(entry.reopenedCount ?? 0) > 0 ? (
                    <Badge tone="danger" title={`Kapatıldıktan sonra ${entry.reopenedCount} kez geri döndü`}>
                      Geri döndü
                    </Badge>
                  ) : null}
                </span>
              ) : null}
              {/* The face: the sentence with its formulas drawn, clamped until opened. */}
              <span
                className={cn(
                  'block text-sm text-fg',
                  open ? 'whitespace-pre-line' : 'line-clamp-2',
                  entry.isResolved && 'line-through',
                )}
              >
                <MathText lines={open}>{entry.body}</MathText>
              </span>
              {!open && entry.correction ? (
                <span className="flex items-start gap-1 text-xs text-success">
                  <CircleCheckBig className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span className="line-clamp-1 min-w-0">
                    Doğrusu: <MathText>{entry.correction.replace(/\s*\n+\s*/g, ' ')}</MathText>
                  </span>
                </span>
              ) : null}
              {!open && entry.vague && !entry.isResolved ? (
                <span className="flex items-center gap-1 text-xs text-warning">
                  <CircleHelp className="size-3.5 shrink-0" aria-hidden />
                  Belirsiz: neyi yanlış yaptığını söylemiyor
                </span>
              ) : null}
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fg-muted">
                <span>{entry.isResolved && entry.resolvedLabel ? `${entry.meta} · ${entry.resolvedLabel}` : entry.meta}</span>
                {entry.fileCount > 0 ? (
                  <span className="inline-flex items-center gap-0.5" aria-label={`${entry.fileCount} ek`}>
                    <Paperclip className="size-3" aria-hidden />
                    {entry.fileCount}
                  </span>
                ) : null}
              </span>
            </span>
          </button>
          <div className="flex shrink-0 items-center gap-2">
            {entry.isResolved ? (
              <Button
                size="sm"
                variant="secondary"
                icon={RotateCcw}
                disabled={busy}
                aria-label={`"${entry.body}" maddesini yeniden aç`}
                onClick={() => actions.reopen(entry.id)}
              >
                Geri aç
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                icon={Check}
                disabled={busy}
                aria-label={`"${entry.body}" maddesini çözüldü olarak işaretle`}
                onClick={() => actions.resolve(entry.id)}
                className="border-success/30 bg-success-muted text-success hover:bg-success-muted/80"
              >
                Çözdüm
              </Button>
            )}
            <Menu
              label="Madde seçenekleri"
              trigger={(props) => (
                <IconButton
                  {...props}
                  icon={MoreHorizontal}
                  size="sm"
                  label="Düzenle ya da sil"
                  className="opacity-70 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
                />
              )}
            >
              <MenuItem icon={PencilLine} onSelect={startEditing}>
                Düzenle
              </MenuItem>
              <MenuItem icon={CircleCheckBig} onSelect={startCorrecting}>
                {entry.correction ? 'Doğrusunu düzenle' : 'Doğrusunu yaz'}
              </MenuItem>
              {cardsOpen && !entry.isResolved && !actions.hasCard(entry.id) ? (
                <MenuItem icon={Layers} onSelect={() => actions.toCards([entry.id])} disabled={actions.writingCards}>
                  Karta çevir
                </MenuItem>
              ) : null}
              {files ? (
                <MenuItem icon={Paperclip} onSelect={() => setOpen(true)}>
                  {entry.fileCount > 0 ? 'Eklerini göster' : 'Ek ekle'}
                </MenuItem>
              ) : null}
              <MenuItem icon={Trash2} tone="danger" onSelect={() => void handleDelete()}>
                Sil
              </MenuItem>
            </Menu>
          </div>
        </div>
      )}

      {open ? (
        <div id={panelId} className="space-y-3 pb-4 sm:pl-6">
          {!editing && entry.vague && !entry.isResolved ? (
            <div className="space-y-2 rounded-lg bg-warning-muted px-3 py-3">
              <p className="text-xs text-fg">
                Bu kayıt neyi yanlış yaptığını söylemiyor; tekrar okumak bir şeyi düzeltmez. Kısa bir teşhis sınavıyla asıl hatayı bulalım ya da kaydı sil.
              </p>
              <div className="flex flex-wrap gap-2">
                <Link
                  to={assistantAskPath(
                    `K1 konusunda şurada zorlandım: "${entry.body}". Nerede takıldığımı bulmak için 5 soruluk kısa bir teşhis sınavı hazırla; her soru konunun farklı bir adımını yoklasın. Bitirince yanlışlarımı hata defterine yazacağım.`,
                    { kind: 'topic', id: entry.topicId },
                    { needs: 'files' },
                  )}
                  className={buttonStyles({ size: 'sm', variant: 'secondary' })}
                >
                  <Search className="size-3.5" aria-hidden />
                  Nerede takıldığımı bul
                </Link>
                <OutsideAiButton
                  text={`K1 konusunda şurada zorlandım: "${entry.body}". Nerede takıldığımı bulmak için 5 soruluk kısa bir teşhis sınavı hazırla; her soru konunun farklı bir adımını yoklasın. Bitirince yanlışlarımı hata defterine yazacağım.`}
                  refs={{ kind: 'topic', id: entry.topicId }}
                  needs="files"
                  size="sm"
                />
                <Button size="sm" variant="danger-soft" icon={Trash2} onClick={() => void handleDelete()}>
                  Sil
                </Button>
              </div>
            </div>
          ) : null}
          {!editing ? (
            correcting ? (
              <form onSubmit={onSaveCorrection} className="space-y-2">
                <TextArea
                  label="Doğrusu"
                  value={correction}
                  onChange={(event) => setCorrection(event.target.value)}
                  maxLength={MISTAKE_CORRECTION_MAX}
                  rows={3}
                  autoFocus
                  placeholder="Örn. u, LIATE sırasında önce gelen: ln x. Formül için $…$ kullanabilirsin."
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" size="sm">
                    Kaydet
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setCorrecting(false)}>
                    Vazgeç
                  </Button>
                  {entry.correction ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="danger-soft"
                      onClick={() => {
                        actions.setCorrection(entry.id, '');
                        setCorrecting(false);
                      }}
                    >
                      Doğrusunu kaldır
                    </Button>
                  ) : null}
                </div>
              </form>
            ) : entry.vague && !entry.isResolved ? null : entry.correction ? (
              <div className="rounded-lg border-l-2 border-success bg-success-muted/50 px-3 py-2">
                <p className="text-xs font-medium text-success">Doğrusu</p>
                <EntryText text={entry.correction} className="text-sm text-fg" />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-muted px-3 py-2">
                <p className="min-w-0 flex-1 text-xs text-fg-muted">
                  Doğrusu yazılmadı. Yanına doğrusunu yazarsan tekrar ederken neye bakacağını bilirsin; “Otomatik kart” açıksa karta da dönüşür.
                </p>
                <Button size="sm" variant="secondary" icon={PencilLine} onClick={startCorrecting}>
                  Doğrusunu yaz
                </Button>
                <Link
                  to={assistantAskPath('H1 hatamın doğrusunu kısaca açıkla ve "Doğrusu" olarak hata defterime yaz.', { kind: 'mistake', id: entry.id }, { needs: 'write' })}
                  className={buttonStyles({ size: 'sm', variant: 'ghost' })}
                >
                  <Sparkles className="size-3.5" aria-hidden />
                  Asistana sor
                </Link>
                <OutsideAiButton
                  text={'H1 hatamın doğrusunu kısaca açıkla ve "Doğrusu" olarak hata defterime yaz.'}
                  refs={{ kind: 'mistake', id: entry.id }}
                  needs="write"
                  variant="ghost"
                  size="sm"
                />
              </div>
            )
          ) : null}
          {!editing ? (
            <div className="flex flex-wrap items-center gap-2">
              {entry.concept && !entry.chip ? (
                <span className="text-xs text-fg-muted">Etiket: {entry.concept}</span>
              ) : null}
              <Button size="sm" variant="secondary" icon={PencilLine} onClick={startEditing}>
                Düzenle
              </Button>
            </div>
          ) : null}
          {files ? files(entry) : null}
        </div>
      ) : null}
    </div>
  );
}
