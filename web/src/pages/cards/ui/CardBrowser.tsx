import { CARD_KIND_LABELS, type CardKind } from '@contracts/cards.contract';
import { type Card, cardAnswer, CardLine, cardQuestion, intervalLabel } from '@entities/card';
import { cn } from '@shared/lib/cn';
import { Badge, Button, Card as Panel, CardHeader, EmptyState, IconButton, SegmentedControl, Skeleton, TextField } from '@shared/ui';
import { Brackets, Image as ImageIcon, Layers, ListFilter, NotebookPen, Pause, Play, RotateCcw, Search, Trash2, X } from 'lucide-react';
import type { CardSort, CardsPageModel, KindFilter, StatusFilter } from '../model/useCardsPage';

const KIND_ICON: Record<CardKind, typeof Layers> = { basic: Layers, cloze: Brackets, mistake: NotebookPen, image: ImageIcon };

const STATUS_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
  { value: 'active', label: 'Sorulanlar' },
  { value: 'suspended', label: 'Askıda' },
  { value: 'all', label: 'Hepsi' },
];

/** "yeni", "şimdi", "3 gün sonra": when the card comes again. */
function nextLabel(card: Card): string {
  if (card.status === 'suspended') return 'askıda';
  if (card.schedule.state === 0) return 'yeni';
  const wait = new Date(card.schedule.due).getTime() - Date.now();
  return wait <= 0 ? 'şimdi' : `${intervalLabel(wait)} sonra`;
}

const selectClass =
  'h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-fg shadow-soft hover:border-border-strong focus-visible:border-primary focus-visible:outline-none';

/** Every card, searched and filtered, one line each; several at once can be paused, relearned or deleted. */
export function CardBrowser({ vm }: { vm: CardsPageModel }) {
  const { filters } = vm;
  const ids = vm.filtered.map((card) => card.id);
  const allSelected = ids.length > 0 && ids.every((id) => vm.selected.has(id));
  const selected = [...vm.selected];

  return (
    <Panel>
      <CardHeader icon={ListFilter} title="Bütün kartlar" description={`${vm.filtered.length} kart`} />
      <div className="flex flex-wrap items-end gap-2 px-5 pb-3">
        <div className="min-w-48 flex-1">
          <TextField
            label="Kartlarda ara"
            hideLabel
            value={filters.query}
            onChange={(event) => filters.setQuery(event.target.value)}
            placeholder="Kartlarda ara…"
            trailing={<Search className="size-4 text-fg-subtle" aria-hidden />}
          />
        </div>
        <select aria-label="Ders" value={filters.courseId ?? ''} onChange={(event) => filters.setCourseId(event.target.value || null)} className={selectClass}>
          <option value="">Bütün dersler</option>
          {vm.courses.map((course) => (
            <option key={course.id} value={course.id}>
              {course.label}
            </option>
          ))}
        </select>
        <select aria-label="Kart türü" value={filters.kind} onChange={(event) => filters.setKind(event.target.value as KindFilter)} className={selectClass}>
          <option value="all">Bütün türler</option>
          {(Object.keys(CARD_KIND_LABELS) as CardKind[]).map((kind) => (
            <option key={kind} value={kind}>
              {CARD_KIND_LABELS[kind]}
            </option>
          ))}
        </select>
        <select aria-label="Sıralama" value={filters.sort} onChange={(event) => filters.setSort(event.target.value as CardSort)} className={selectClass}>
          <option value="new">En yeni</option>
          <option value="due">Sırası yakın</option>
          <option value="lapses">En çok unutulan</option>
        </select>
        <SegmentedControl<StatusFilter> label="Durum" options={STATUS_OPTIONS} value={filters.status} onChange={filters.setStatus} />
      </div>
      {vm.topicFilter ? (
        <div className="px-5 pb-3">
          <button type="button" onClick={vm.clearTopicFilter} className="inline-flex items-center gap-1.5 rounded-full bg-success-muted px-2.5 py-1 text-xs font-medium text-success">
            Yalnızca bir konunun kartları
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      ) : null}

      {vm.loading ? (
        <div className="space-y-2 px-5 pb-5">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : vm.filtered.length === 0 ? (
        <EmptyState
          icon={Layers}
          title={vm.all.length === 0 ? 'Henüz kartın yok' : 'Bu süzgece uyan kart yok'}
          message={
            vm.all.length === 0
              ? vm.mistakes.enabled
                ? 'Otomatik kart açık: hata defterinde doğrusunu yazdığın maddeler ve mini sınavda yanlış yaptığın sorular kendiliğinden karta dönüşür. Ayrıca elle ekleyebilir ya da asistana bir dosyadan kart çıkarttırabilirsin.'
                : 'Kartlar yalnızca sen istediğinde oluşur: elle ekle, asistana bir dosyadan ya da konudan kart çıkarttır, mini sınavın sonunda yanlışlarını karta çevir.'
              : 'Aramayı ya da süzgeçleri değiştir.'
          }
          action={vm.all.length === 0 ? { label: 'Kart ekle', onClick: () => vm.openEditor(null) } : undefined}
        />
      ) : (
        <>
          <div className="flex items-center gap-3 border-y border-border bg-surface-muted/50 px-5 py-2 text-xs text-fg-muted">
            <input
              type="checkbox"
              aria-label="Hepsini seç"
              checked={allSelected}
              onChange={() => (allSelected ? vm.clearSelection() : vm.selectAll(ids))}
              className="size-4 accent-[var(--primary)]"
            />
            <span className="flex-1">Kart</span>
            <span className="hidden w-32 sm:block">Konu</span>
            <span className="w-24 text-right">Sırası</span>
          </div>
          <ul className="divide-y divide-border">
            {vm.visible.map((card) => {
              const Icon = KIND_ICON[card.kind];
              return (
                <li key={card.id} className={cn('group flex items-center gap-3 px-5 py-2.5', card.status === 'suspended' && 'opacity-60')}>
                  <input
                    type="checkbox"
                    aria-label="Seç"
                    checked={vm.selected.has(card.id)}
                    onChange={() => vm.toggle(card.id)}
                    className="size-4 shrink-0 accent-[var(--primary)]"
                  />
                  <button type="button" onClick={() => vm.openEditor(card)} className="flex min-w-0 flex-1 items-start gap-2.5 text-left">
                    <Icon className="mt-0.5 size-4 shrink-0 text-fg-subtle" aria-label={CARD_KIND_LABELS[card.kind]} />
                    <span className="min-w-0">
                      <span className="line-clamp-1 text-sm text-fg">
                        <CardLine>{cardQuestion(card)}</CardLine>
                      </span>
                      <span className="line-clamp-1 text-xs text-fg-muted">
                        <CardLine>{cardAnswer(card) || '—'}</CardLine>
                      </span>
                    </span>
                  </button>
                  <span className="hidden w-32 truncate text-xs text-fg-muted sm:block" title={card.topicTitle ?? undefined}>
                    {card.topicTitle ?? '—'}
                  </span>
                  <span className="flex w-24 shrink-0 flex-col items-end gap-0.5">
                    <span className="text-xs text-fg-muted tabular-nums">{nextLabel(card)}</span>
                    {card.schedule.lapses > 0 ? <Badge tone={card.schedule.lapses >= 4 ? 'danger' : 'neutral'}>{card.schedule.lapses}× unutuldu</Badge> : null}
                  </span>
                </li>
              );
            })}
          </ul>
          {vm.visible.length < vm.filtered.length ? (
            <div className="border-t border-border px-5 py-3 text-center">
              <Button size="sm" variant="ghost" onClick={vm.showMore}>
                Daha fazla göster ({vm.filtered.length - vm.visible.length})
              </Button>
            </div>
          ) : null}
        </>
      )}

      {selected.length > 0 ? (
        <div
          role="toolbar"
          aria-label="Seçili kartlar"
          className="sticky bottom-4 z-20 mx-auto mb-4 flex w-fit max-w-full flex-wrap items-center gap-1.5 rounded-2xl border border-border bg-surface px-3 py-2 shadow-raised"
        >
          <span className="px-1 text-sm font-medium text-fg tabular-nums">{selected.length} seçili</span>
          <Button size="sm" variant="ghost" icon={Pause} onClick={() => vm.suspend(selected, true)}>
            Askıya al
          </Button>
          <Button size="sm" variant="ghost" icon={Play} onClick={() => vm.suspend(selected, false)}>
            Yeniden sor
          </Button>
          <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => void vm.resetCards(selected)}>
            Baştan öğren
          </Button>
          <Button size="sm" variant="ghost" icon={Trash2} className="text-danger" onClick={() => vm.removeCards(selected)}>
            Sil
          </Button>
          <IconButton icon={X} size="sm" label="Seçimi kaldır" onClick={vm.clearSelection} />
        </div>
      ) : null}
    </Panel>
  );
}
