import { MISTAKE_BODY_MAX, MISTAKE_CONCEPT_MAX } from '@entities/topic-mistake';
import { MistakeFiles } from '@features/attachments';
import { MistakeComposer, MistakeEntry, type MistakeEntryModel } from '@features/mistake-book';
import { topicPath } from '@shared/config';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  SegmentedControl,
  TextArea,
  TextField,
  ToggleChip,
} from '@shared/ui';
import { confirmAction } from '@shared/lib/confirm';
import { BookOpen, CircleHelp, Layers, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { BookFilter, NotebookController, TopicOption } from '../model/useNotebookPage';

const mistakeFiles = (entry: MistakeEntryModel) => <MistakeFiles mistakeId={entry.id} topicId={entry.topicId} />;

const FILTER_OPTIONS: { value: BookFilter; label: string }[] = [
  { value: 'open', label: 'Açık' },
  { value: 'resolved', label: 'Çözülen' },
  { value: 'all', label: 'Hepsi' },
];

export function MistakesTab({ vm }: { vm: NotebookController }) {
  const { mistakes } = vm;

  const filters = FILTER_OPTIONS.map((option) => ({
    value: option.value,
    label:
      option.value === 'open' && mistakes.openCount > 0
        ? `Açık (${mistakes.openCount})`
        : option.value === 'resolved' && mistakes.resolvedCount > 0
          ? `Çözülen (${mistakes.resolvedCount})`
          : option.value === 'all' && mistakes.totalCount > 0
            ? `Hepsi (${mistakes.totalCount})`
            : option.label,
  }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-fg-muted">
          Somut hataların burada, kendi cümlenle ve yanında doğrusuyla. Değerlendirmede “integralde zorlandım” gibi genel
          zorlanmalar deftere girmez; tekrarı öne alır. Açık maddeler o konunun görevini açtığında karşına çıkar.
        </p>
        {mistakes.topicOptions.length > 0 && !mistakes.showGlobalComposer ? (
          <Button size="sm" variant="secondary" icon={Plus} onClick={mistakes.onOpenGlobalComposer}>
            Yeni madde ekle
          </Button>
        ) : null}
      </div>

      {mistakes.vagueIds.length > 0 ? <VagueEntriesBanner mistakes={mistakes} /> : null}
      {mistakes.cardableIds.length > 0 ? <ToCardsBar mistakes={mistakes} /> : null}

      {mistakes.showGlobalComposer ? (
        <GlobalMistakeComposer
          topics={mistakes.topicOptions}
          onAdd={mistakes.actions.add}
          onClose={mistakes.onCloseGlobalComposer}
        />
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <SegmentedControl<BookFilter>
          label="Defter filtresi"
          options={filters}
          value={mistakes.filter}
          onChange={mistakes.onFilter}
        />
        <div className="w-full sm:w-72">
          <TextField
            label="Defterde ara"
            hideLabel
            value={mistakes.search}
            onChange={(event) => mistakes.onSearch(event.target.value)}
            placeholder="Defterde ara (konu, ders, kelime)…"
          />
        </div>
      </div>

      {mistakes.courses.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Ders filtresi">
          {mistakes.courses.map((label) => (
            <ToggleChip
              key={label}
              selected={mistakes.course === label}
              onClick={() => mistakes.onCourse(label)}
            >
              {label}
            </ToggleChip>
          ))}
        </div>
      ) : null}

      <MistakeGroupList mistakes={mistakes} />
    </div>
  );
}

/**
 * Entries an earlier check-in wrote without saying what went wrong
 * ("integralde zorlandım", "Carnot seti: takıldım"). Each one offers, when
 * opened, to find the real mistake; here they can all go at once.
 */
function VagueEntriesBanner({ mistakes }: { mistakes: NotebookController['mistakes'] }) {
  const count = mistakes.vagueIds.length;
  const removeAll = async () => {
    const confirmed = await confirmAction({
      title: `${count} belirsiz madde silinsin mi?`,
      message: 'Neyi yanlış yaptığını söylemeyen, değerlendirmeden gelmiş maddeler silinir; geri alınamaz. Tekrar takvimine etkileri sürer.',
      confirmLabel: 'Sil',
      tone: 'danger',
    });
    if (confirmed) mistakes.actions.removeMany(mistakes.vagueIds);
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/40 bg-warning-muted px-4 py-3">
      <CircleHelp className="size-5 shrink-0 text-warning" aria-hidden />
      <p className="min-w-0 flex-1 text-xs text-fg">
        <span className="font-semibold">{count} madde belirsiz:</span> değerlendirmeden geldi ama neyi yanlış yaptığını söylemiyor.
        Birini açıp “Nerede takıldığımı bul” ile asıl hatayı bulabilir ya da hepsini silebilirsin.
      </p>
      <Button size="sm" variant="danger-soft" icon={Trash2} loading={mistakes.actions.removingMany} onClick={() => void removeAll()}>
        Belirsizleri sil ({count})
      </Button>
    </div>
  );
}

/**
 * "Hataları karta çevir": open, concrete entries without a card become
 * engineering cards — the trap set again as a question, the rule behind it,
 * the student's own sentence kept as a note. Vague ones are said so.
 */
function ToCardsBar({ mistakes }: { mistakes: NotebookController['mistakes'] }) {
  const count = mistakes.cardableIds.length;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface-muted/60 px-4 py-3">
      <Layers className="size-5 shrink-0 text-fg-muted" aria-hidden />
      <p className="min-w-0 flex-1 text-xs text-fg-muted">
        <span className="font-semibold text-fg">{count} somut madde</span> henüz kart değil. Karta çevrilince ön yüzde aynı tuzak bir soru
        olarak, arkada doğru kural ve nedeni olur; senin cümlen not olarak kalır.
      </p>
      <Button size="sm" variant="secondary" icon={Layers} loading={mistakes.actions.writingCards} onClick={() => mistakes.actions.toCards(mistakes.cardableIds)}>
        Hataları karta çevir ({count})
      </Button>
    </div>
  );
}

function MistakeGroupList({ mistakes }: { mistakes: NotebookController['mistakes'] }) {
  if (mistakes.groups.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={BookOpen}
          title={
            mistakes.isFiltered
              ? 'Eşleşen madde yok'
              : mistakes.filter === 'resolved'
                ? 'Çözülen madde yok'
                : mistakes.filter === 'open' && mistakes.resolvedCount > 0
                  ? 'Açık madde kalmadı'
                  : 'Defter boş'
          }
          message={
            mistakes.isFiltered
              ? 'Aramayı ya da ders filtresini değiştir.'
              : mistakes.filter === 'resolved'
                ? 'Bir maddeyi çözdüğünde burada birikir.'
                : 'Değerlendirmede nerede takıldığını yazdıkça buraya işlenir. Bir konuyu seçerek elle de ekleyebilirsin.'
          }
          action={
            mistakes.isFiltered
              ? { label: 'Filtreleri temizle', onClick: mistakes.onClearFilters }
              : mistakes.topicOptions.length > 0 && !mistakes.showGlobalComposer
                ? { label: 'Yeni madde ekle', onClick: mistakes.onOpenGlobalComposer }
                : undefined
          }
        />
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {mistakes.groups.map((group) => (
        <Card key={group.topicId}>
          <CardHeader
            title={group.topicTitle}
            description={`${group.courseLabel} · ${group.summary}`}
            actions={
              <Link
                to={topicPath(group.topicId)}
                className="text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
                aria-label={`${group.topicTitle} konusunun ayrıntısı`}
              >
                Konu ›
              </Link>
            }
          />
          <CardBody className="space-y-3 border-t border-border pt-3">
            <div>
              {group.entries.map((entry) => (
                <MistakeEntry key={entry.id} entry={entry} actions={mistakes.actions} files={mistakeFiles} />
              ))}
            </div>

            {mistakes.addingTopicId === group.topicId ? (
              <MistakeComposer
                topicId={group.topicId}
                actions={mistakes.actions}
                onDone={mistakes.onStopAdding}
              />
            ) : (
              <button
                type="button"
                onClick={() => mistakes.onStartAdding(group.topicId)}
                className="inline-flex items-center gap-1 text-xs font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
              >
                + Bu konuya madde ekle
              </button>
            )}
          </CardBody>
        </Card>
      ))}
    </div>
  );
}

function GlobalMistakeComposer({
  topics,
  onAdd,
  onClose,
}: {
  topics: readonly TopicOption[];
  onAdd: (topicId: string, body: string, concept: string | null) => boolean;
  onClose: () => void;
}) {
  const [topicId, setTopicId] = useState(topics[0]?.id ?? '');
  const [body, setBody] = useState('');
  const [concept, setConcept] = useState('');

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!topicId) return;
    if (!onAdd(topicId, body, concept.trim() === '' ? null : concept)) return;
    setBody('');
    setConcept('');
    onClose();
  };

  return (
    <Card>
      <CardHeader title="Deftere yeni madde ekle" description="Konuyu seç ve takıldığın yeri kendi cümlenle yaz." />
      <CardBody>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="flex flex-col gap-2">
            <label htmlFor="mistake-topic-select" className="text-xs font-medium text-fg">
              Konu (izlence sırasıyla)
            </label>
            <select
              id="mistake-topic-select"
              value={topicId}
              onChange={(event) => setTopicId(event.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg shadow-soft focus-visible:border-primary focus-visible:outline-none"
            >
              {topics.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {topic.label}
                </option>
              ))}
            </select>
          </div>
          <TextArea
            label="Nerede takıldın?"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={MISTAKE_BODY_MAX}
            rows={2}
            placeholder="Örn. birim çevirirken paydayı ters alıyorum"
          />
          <TextField
            label="Kısa etiket (isteğe bağlı)"
            value={concept}
            onChange={(event) => setConcept(event.target.value)}
            maxLength={MISTAKE_CONCEPT_MAX}
            placeholder="Örn. Mol hesapları"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" icon={Plus}>
              Deftere ekle
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>
              Vazgeç
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

