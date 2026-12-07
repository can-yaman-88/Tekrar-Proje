import { CARD_KIND_LABELS, type CardType, type ImageMask } from '@contracts/cards.contract';
import { clozeNumbers } from '@domain/cloze';
import {
  type Card,
  CardContent,
  cardRepository,
  CARD_IMAGE_TYPES,
  groupKeyOf,
  MAX_CARD_IMAGE_BYTES,
  newSchedule,
  useCardImageUrl,
  useCards,
  useCreateCards,
  useDeleteCards,
  useSaveCloze,
  useSavePhoto,
  useUpdateCard,
} from '@entities/card';
import { confirmAction } from '@shared/lib/confirm';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Callout, Dialog, SegmentedControl, TextArea, TextField } from '@shared/ui';
import { Brackets, Eye, ImagePlus, PencilLine, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { wrapCloze } from '../model/cloze';
import { CardTypeSelect } from './CardTypeSelect';
import { MaskEditor } from './MaskEditor';
import { TopicSelect } from './TopicSelect';

type NewKind = 'basic' | 'cloze' | 'image';

export interface CardEditorDialogProps {
  open: boolean;
  onClose: () => void;
  /** The card to edit; null makes a new one. */
  card?: Card | null;
  defaultTopicId?: string | null;
  defaultKind?: NewKind;
}

const BASIC_TYPES: readonly CardType[] = [
  'first_step',
  'sanity_check',
  'trap_correction',
  'quiz_variant',
  'situation_action',
];
const CLOZE_TYPES: readonly CardType[] = ['cloze_boundary'];

const KIND_OPTIONS: readonly { value: NewKind; label: string }[] = [
  { value: 'basic', label: 'Soru–cevap' },
  { value: 'cloze', label: 'Boşluk doldurma' },
  { value: 'image', label: 'Fotoğraflı' },
];

/**
 * A card, new or edited: a question and its answer, a sentence with blanks
 * (one card per blank), or a photo with parts hidden (one card per part).
 * Editing a note's card changes the whole note; its cards keep their schedules.
 */
export function CardEditorDialog({ open, onClose, card = null, defaultTopicId = null, defaultKind = 'basic' }: CardEditorDialogProps) {
  // Mounted only while open: every opening starts from the card as it is now.
  return open ? <EditorBody onClose={onClose} card={card} defaultTopicId={defaultTopicId} defaultKind={defaultKind} /> : null;
}

function EditorBody({ onClose, card, defaultTopicId, defaultKind }: { onClose: () => void; card: Card | null; defaultTopicId: string | null; defaultKind: NewKind }) {
  const editing = card !== null;
  const all = useCards();
  const siblings = useMemo(
    () => (card ? (all.data ?? []).filter((row) => groupKeyOf(row) === groupKeyOf(card) || row.id === card.id) : []),
    [all.data, card],
  );
  const [kind, setKind] = useState<NewKind | 'mistake'>(card ? (card.kind === 'mistake' ? 'mistake' : card.kind) : defaultKind);
  const [topicId, setTopicId] = useState<string | null>(card ? card.topicId : defaultTopicId);
  const [front, setFront] = useState(card?.kind === 'basic' || card?.kind === 'mistake' ? card.front : '');
  const [back, setBack] = useState(card?.kind === 'basic' || card?.kind === 'mistake' ? card.back : '');
  const [text, setText] = useState(card?.kind === 'cloze' ? card.front : '');
  const [title, setTitle] = useState(card?.kind === 'image' ? card.front : '');
  const [extra, setExtra] = useState(card?.extra ?? '');
  const [cardType, setCardType] = useState<CardType | null>(card?.cardType ?? null);
  // A type fits its kind: a boundary card is a cloze, the others are question and answer.
  const typeOptions = kind === 'basic' ? BASIC_TYPES : kind === 'cloze' ? CLOZE_TYPES : [];
  const typeFor = (value: CardType | null) => (value !== null && typeOptions.includes(value) ? value : null);
  const [masks, setMasks] = useState<ImageMask[]>(card?.kind === 'image' ? (card.imageMasks ?? []) : []);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clozeRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const savedPhotoUrl = useCardImageUrl(card?.kind === 'image' ? card.imagePath : null);

  const create = useCreateCards();
  const update = useUpdateCard();
  const saveCloze = useSaveCloze();
  const savePhoto = useSavePhoto();
  const remove = useDeleteCards();

  useEffect(() => () => {
    if (photo) URL.revokeObjectURL(photo.url);
  }, [photo]);

  const blanks = clozeNumbers(text);
  const valid =
    kind === 'cloze'
      ? blanks.length > 0
      : kind === 'image'
        ? masks.length > 0 && (editing || photo !== null)
        : front.trim().length > 0 && (kind === 'mistake' || back.trim().length > 0);

  const previewCard: Card | null = useMemo(() => {
    const base: Card = {
      id: card?.id ?? 'preview',
      topicId,
      courseId: null,
      kind: kind === 'mistake' ? 'mistake' : kind,
      cardType: typeFor(cardType),
      studentNote: card?.studentNote ?? null,
      front: kind === 'cloze' ? text : kind === 'image' ? title : front,
      back,
      extra: extra.trim() || null,
      clozeIndex: kind === 'cloze' ? (blanks[0] ?? 1) : null,
      groupId: null,
      imagePath: card?.imagePath ?? null,
      imageMasks: masks,
      maskIndex: 0,
      source: 'manual',
      mistakeId: null,
      attachmentId: null,
      messageId: null,
      status: 'active',
      schedule: newSchedule(new Date()),
      createdAt: new Date().toISOString(),
      topicTitle: null,
      topicWeek: null,
      courseLabel: null,
    };
    return kind === 'image' && !card ? null : base;
    // typeFor reads only kind and cardType, both listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card, topicId, kind, cardType, text, title, front, back, extra, blanks, masks]);

  const pickPhoto = (file: File | undefined) => {
    if (!file) return;
    if (!(CARD_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setError('Fotoğraflı kart için JPG, PNG ya da WEBP seç.');
      return;
    }
    if (file.size > MAX_CARD_IMAGE_BYTES) {
      setError('Fotoğraf en fazla 10 MB olabilir.');
      return;
    }
    setError(null);
    setMasks([]);
    setPhoto({ file, url: URL.createObjectURL(file) });
  };

  const makeBlank = (sameNumber: boolean) => {
    const element = clozeRef.current;
    const start = element?.selectionStart ?? text.length;
    const end = element?.selectionEnd ?? text.length;
    const next = wrapCloze(text, start, end, sameNumber);
    setText(next.text);
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(next.caret, next.caret);
    });
  };

  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    const note = extra.trim() || null;
    const boundary = typeFor(cardType) === 'cloze_boundary' ? 'cloze_boundary' : null;
    try {
      if (!editing) {
        if (kind === 'basic') await create.mutateAsync({ kind: 'basic', topicId, front, back, extra: note, cardType: typeFor(cardType) });
        else if (kind === 'cloze') await create.mutateAsync({ kind: 'cloze', topicId, text, extra: note, cardType: boundary });
        else if (photo) {
          const path = await cardRepository.uploadImage(photo.file);
          try {
            await create.mutateAsync({ kind: 'image', topicId, title, imagePath: path, masks, extra: note });
          } catch (failure) {
            await cardRepository.discardImage(path).catch(() => undefined);
            throw failure;
          }
        }
        const count = kind === 'cloze' ? blanks.length : kind === 'image' ? masks.length : 1;
        showToast(count > 1 ? `${count} kart eklendi.` : 'Kart eklendi.', 'success');
      } else if (card.kind === 'cloze') {
        await saveCloze.mutateAsync({ siblings, text, topicId, extra: note, cardType: boundary });
        showToast('Kart kaydedildi.', 'success');
      } else if (card.kind === 'image') {
        await savePhoto.mutateAsync({ ids: siblings.map((row) => row.id), title, masks, topicId, extra: note });
        showToast('Kart kaydedildi.', 'success');
      } else {
        await update.mutateAsync({
          id: card.id,
          edit: { topicId, front, back, extra: note, ...(card.kind === 'basic' ? { cardType: typeFor(cardType) } : {}) },
        });
        showToast('Kart kaydedildi.', 'success');
      }
      onClose();
    } catch (failure) {
      setError(describeError(failure).message);
    } finally {
      setSaving(false);
    }
  };

  const deleteNote = async () => {
    if (!card) return;
    const ids = siblings.length > 1 ? siblings.map((row) => row.id) : [card.id];
    const confirmed = await confirmAction({
      title: ids.length > 1 ? `${ids.length} kart silinsin mi?` : 'Kart silinsin mi?',
      message: ids.length > 1 ? 'Bu notun bütün kartları ve tekrar geçmişleri silinecek.' : 'Kart ve tekrar geçmişi silinecek.',
      confirmLabel: 'Sil',
      tone: 'danger',
    });
    if (!confirmed) return;
    remove.mutate(ids, {
      onSuccess: () => showToast('Silindi.', 'success'),
      onError: (failure) => showToast(describeError(failure).message, 'danger'),
    });
    onClose();
  };

  const imageSrc = photo?.url ?? savedPhotoUrl.data ?? null;

  return (
    <Dialog
      open
      onClose={onClose}
      title={editing ? 'Kartı düzenle' : 'Yeni kart'}
      description={
        editing
          ? siblings.length > 1
            ? `${CARD_KIND_LABELS[card.kind]} · bu notun ${siblings.length} kartı birlikte değişir; tekrar takvimleri korunur.`
            : CARD_KIND_LABELS[card.kind]
          : 'Kart bir şeyi sorar: bir tanım, bir formül, bir adım. Kısa tut.'
      }
      size="lg"
      footer={
        <>
          {editing ? (
            <Button variant="danger-soft" icon={Trash2} onClick={() => void deleteNote()} className="mr-auto">
              Sil
            </Button>
          ) : null}
          {previewCard ? (
            <Button variant="ghost" icon={previewing ? PencilLine : Eye} onClick={() => setPreviewing((value) => !value)}>
              {previewing ? 'Düzenle' : 'Önizle'}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button onClick={() => void save()} disabled={!valid} loading={saving}>
            {editing ? 'Kaydet' : kind === 'cloze' && blanks.length > 1 ? `${blanks.length} kart ekle` : kind === 'image' && masks.length > 1 ? `${masks.length} kart ekle` : 'Ekle'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!editing ? <SegmentedControl<NewKind> label="Kart türü" options={KIND_OPTIONS} value={kind as NewKind} onChange={(value) => { setKind(value); setPreviewing(false); }} /> : null}
        <TopicSelect value={topicId} onChange={setTopicId} />
        {typeOptions.length > 0 && !previewing ? <CardTypeSelect value={typeFor(cardType)} onChange={setCardType} options={typeOptions} /> : null}

        {previewing && previewCard ? (
          <div className="space-y-3 rounded-xl border border-border bg-surface-muted/50 p-5">
            <p className="text-xs font-medium text-fg-muted">Soru</p>
            <CardContent card={previewCard} revealed={false} />
            <p className="border-t border-border pt-3 text-xs font-medium text-fg-muted">Cevap açıldığında</p>
            <CardContent card={previewCard} revealed />
          </div>
        ) : kind === 'cloze' ? (
          <div className="space-y-2">
            <TextArea
              ref={clozeRef}
              label="Metin"
              rows={5}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.shiftKey && (event.key === 'c' || event.key === 'C')) {
                  event.preventDefault();
                  makeBlank(event.altKey);
                }
              }}
              placeholder="Gauss yasası, kapalı bir yüzeyden geçen elektrik akısının içerdeki yükün ε₀'a bölümüne eşit olduğunu söyler."
              hint="Bir kelimeyi seçip “Boşluk yap”a bas (Ctrl+Shift+C). Her numara ayrı bir kart olur; aynı numaralı boşluklar birlikte sorulur."
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" icon={Brackets} onClick={() => makeBlank(false)}>
                Boşluk yap
              </Button>
              <Button size="sm" variant="ghost" onClick={() => makeBlank(true)} disabled={blanks.length === 0}>
                Son boşlukla aynı numara
              </Button>
              <span className="text-xs text-fg-muted">{blanks.length === 0 ? 'Henüz boşluk yok' : `${blanks.length} kart: ${blanks.map((n) => `c${n}`).join(', ')}`}</span>
            </div>
          </div>
        ) : kind === 'image' ? (
          <div className="space-y-3">
            <TextField label="Başlık (isteğe bağlı)" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Kalbin bölümleri" />
            {imageSrc ? (
              <MaskEditor src={imageSrc} masks={masks} onChange={setMasks} fixed={editing} />
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  pickPhoto(event.dataTransfer.files[0]);
                }}
                className="flex h-48 w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border text-sm text-fg-muted hover:border-primary hover:text-primary"
              >
                <ImagePlus className="size-6" aria-hidden />
                Fotoğraf seç ya da buraya bırak (JPG, PNG, WEBP · en çok 10 MB)
              </button>
            )}
            {!editing && photo ? (
              <Button size="sm" variant="ghost" icon={ImagePlus} onClick={() => fileRef.current?.click()}>
                Başka fotoğraf seç
              </Button>
            ) : null}
            {editing ? <p className="text-xs text-fg-muted">Kapatılan yerlerin adları değişebilir; yerleri değiştirmek için notu silip yeniden oluştur.</p> : null}
            <input
              ref={fileRef}
              type="file"
              accept={CARD_IMAGE_TYPES.join(',')}
              hidden
              onChange={(event) => {
                pickPhoto(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </div>
        ) : (
          <div className="space-y-3">
            <TextArea
              label={kind === 'mistake' ? 'Hata (ön yüz)' : typeFor(cardType) === 'situation_action' ? 'Durum (ön yüz)' : 'Soru'}
              rows={3}
              value={front}
              onChange={(event) => setFront(event.target.value)}
              placeholder={
                typeFor(cardType) === 'situation_action'
                  ? 'Durum: Sabit katsayılı olmayan, x²y″ + axy′ + by = 0 biçiminde denklem verildi.'
                  : 'Gauss yasası hangi yüzey için yazılır?'
              }
              hint="Markdown ve $…$ arasında formül yazabilirsin."
            />
            <TextArea
              label={
                kind === 'mistake'
                  ? 'Doğrusu (arka yüz)'
                  : typeFor(cardType) === 'situation_action'
                    ? 'Ne yapılır / nasıl yapılır · Olası hata'
                    : 'Cevap'
              }
              rows={3}
              value={back}
              onChange={(event) => setBack(event.target.value)}
              placeholder={
                kind === 'mistake'
                  ? 'Simetriye uyan bir yüzey seçmeliydim: küre, silindir ya da kutu.'
                  : typeFor(cardType) === 'situation_action'
                    ? 'Ne yapılır / nasıl yapılır: y = x^r dene, karakteristik denklemi çöz. · Olası hata: r(r−1) yerine r² yazmak.'
                    : 'Kapalı bir yüzey için.'
              }
            />
          </div>
        )}

        {!previewing ? (
          <TextArea
            label="Not (isteğe bağlı)"
            rows={2}
            value={extra}
            onChange={(event) => setExtra(event.target.value)}
            hint="Cevabın altında görünür: neden böyle, nerede takılınıyor."
          />
        ) : null}
        {error ? <Callout tone="danger">{error}</Callout> : null}
      </div>
    </Dialog>
  );
}
