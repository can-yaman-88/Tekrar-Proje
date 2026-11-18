import { clozeMarks, toCardCloze } from '@domain/note-cloze';
import { type NewCard, useCardTopicOptions, useCreateCards } from '@entities/card';
import { blockOfSelection, cardTextOf, foldNoteText, type Note } from '@entities/note';
import { isOpenMistake, MISTAKE_BODY_MAX, topicMistakeRepository, useAddMistake } from '@entities/topic-mistake';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { Button, Dialog, SegmentedControl, TextArea } from '@shared/ui';
import { BookMarked, Layers } from 'lucide-react';
import { useMemo, useState } from 'react';

/** The most open entries one topic keeps in the mistake book (the book's own rule). */
const MAX_OPEN_PER_TOPIC = 3;

function TopicPicker({ value, onChange, required }: { value: string; onChange: (id: string) => void; required?: boolean }) {
  const topics = useCardTopicOptions();
  const sorted = useMemo(
    () => [...(topics.data ?? [])].sort((a, b) => a.courseLabel.localeCompare(b.courseLabel, 'tr') || (a.weekNumber ?? 99) - (b.weekNumber ?? 99) || a.position - b.position),
    [topics.data],
  );
  return (
    <label className="flex flex-col gap-1 text-[13px] font-medium text-fg">
      Konu
      <select value={value} onChange={(event) => onChange(event.target.value)} className="h-9 rounded-lg border border-border bg-surface px-2.5 text-sm font-normal text-fg">
        <option value="">{required ? 'Konu seç…' : 'Konusuz'}</option>
        {sorted.map((topic) => (
          <option key={topic.id} value={topic.id}>
            {topic.courseLabel} › {topic.title}
          </option>
        ))}
      </select>
    </label>
  );
}

type CardMode = 'basic' | 'cloze';

/**
 * "Karta çevir": what was selected in the note — with its blanks a cloze
 * card ({{c1::…}}), else a question and its answer — into Kartlar, on the
 * note's topic. The card is studied like any other (FSRS).
 */
export function CardFromNoteDialog({ note, body, selected, onClose }: { note: Note; body: string; selected: string; onClose: () => void }) {
  const create = useCreateCards();
  const block = useMemo(() => blockOfSelection(body, selected), [body, selected]);
  const blockText = block ? cardTextOf(block) : selected;
  const hasBlanks = clozeMarks(blockText).length > 0;
  const quoteParts = block?.kind === 'quote' ? blockText.split('\n') : null;
  const [mode, setMode] = useState<CardMode>(hasBlanks ? 'cloze' : 'basic');
  const [front, setFront] = useState(quoteParts && quoteParts.length > 1 ? (quoteParts[0] ?? selected) : selected);
  const [back, setBack] = useState(quoteParts && quoteParts.length > 1 ? quoteParts.slice(1).join('\n').trim() : '');
  const [cloze, setCloze] = useState(hasBlanks ? toCardCloze(blockText) : `{{c1::${selected}}}`);
  const [topicId, setTopicId] = useState(note.topicId ?? '');

  const save = async () => {
    const input: NewCard =
      mode === 'cloze'
        ? { kind: 'cloze', topicId: topicId || null, text: toCardCloze(cloze), extra: `Not: ${note.title}` }
        : { kind: 'basic', topicId: topicId || null, front: front.trim(), back: back.trim(), extra: `Not: ${note.title}` };
    if (input.kind === 'basic' && (!input.front || !input.back)) {
      showToast('Kartın iki yüzü de dolu olmalı.', 'info');
      return;
    }
    try {
      const made = await create.mutateAsync(input);
      showToast(`${typeof made === 'number' && made > 1 ? `${made} kart` : 'Kart'} Kartlar'a eklendi.`, 'success');
      onClose();
    } catch (error) {
      showToast(describeError(error).message, 'danger');
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Karta çevir"
      description="Kart, Kartlar'da aralıklı tekrarla (FSRS) sorulur. {{…}} boşlukları olan blok boşluk doldurma kartı olur."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={Layers} onClick={() => void save()} loading={create.isPending}>
            Kartı oluştur
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <SegmentedControl<CardMode>
          label="Kart türü"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'basic', label: 'Soru – cevap' },
            { value: 'cloze', label: 'Boşluk doldurma' },
          ]}
        />
        {mode === 'basic' ? (
          <>
            <TextArea label="Ön yüz (soru)" value={front} onChange={(event) => setFront(event.target.value)} rows={3} />
            <TextArea label="Arka yüz (cevap)" value={back} onChange={(event) => setBack(event.target.value)} rows={4} placeholder="Cevabı kendi cümlenle yaz…" />
          </>
        ) : (
          <TextArea
            label="Metin — gizlenecek yerler {{c1::…}}"
            value={cloze}
            onChange={(event) => setCloze(event.target.value)}
            rows={5}
            hint="Bir yeri gizlemek için {{…}} içine al; numaralar otomatik verilir."
          />
        )}
        <TopicPicker value={topicId} onChange={setTopicId} />
      </div>
    </Dialog>
  );
}

/**
 * "Hata defterine gönder": a selected sentence of the note as an entry of the
 * mistake book on a topic — with the book's own rules: at most three open on
 * a topic, never the same sentence twice while open.
 */
export function MistakeFromNoteDialog({ note, selected, onClose }: { note: Note; selected: string; onClose: () => void }) {
  const add = useAddMistake();
  const [text, setText] = useState(selected.slice(0, MISTAKE_BODY_MAX));
  const [topicId, setTopicId] = useState(note.topicId ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async () => {
    if (!topicId) {
      setProblem('Hata defterindeki her madde bir konuya yazılır: konuyu seç.');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const open = (await topicMistakeRepository.listForTopic(topicId)).filter(isOpenMistake);
      const same = foldNoteText(text).replace(/\s+/g, ' ').trim();
      if (open.some((entry) => foldNoteText(entry.body).replace(/\s+/g, ' ').trim() === same)) {
        setProblem('Bu cümle bu konunun hata defterinde zaten açık duruyor.');
        return;
      }
      if (open.length >= MAX_OPEN_PER_TOPIC) {
        setProblem(`Bu konuda ${open.length} açık madde var (en fazla ${MAX_OPEN_PER_TOPIC}). Önce birini çözüldü olarak işaretle.`);
        return;
      }
      await add.mutateAsync({ id: crypto.randomUUID(), topicId, body: text, concept: null });
      showToast('Hata defterine yazıldı.', 'success');
      onClose();
    } catch (error) {
      setProblem(describeError(error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Hata defterine gönder"
      description="Takıldığın yer, konunun hata defterine açık bir madde olarak yazılır; görev açıldığında ve Kokpit'te karşına çıkar."
      footer={
        <>
          {problem ? <span className="mr-auto text-sm text-warning">{problem}</span> : null}
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={BookMarked} onClick={() => void save()} loading={busy}>
            Deftere yaz
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextArea label="Takıldığın yer" value={text} onChange={(event) => setText(event.target.value.slice(0, MISTAKE_BODY_MAX))} rows={3} />
        <TopicPicker value={topicId} onChange={setTopicId} required />
      </div>
    </Dialog>
  );
}
