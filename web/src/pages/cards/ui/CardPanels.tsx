import { CARD_SOURCE_LABELS, LEECH_LAPSES } from '@contracts/cards.contract';
import { type Card, CardContent, CardLine, cardQuestion, CardTypeBadge, isRepairable } from '@entities/card';
import { OutsideAiButton } from '@entities/outside-ai';
import { CARD_ASK_TEXT } from '@shared/config';
import { Badge, Button, Card as Panel, CardHeader, IconButton } from '@shared/ui';
import { Check, PencilLine, RotateCcw, Scissors, Sparkles, Trash2, TriangleAlert, WandSparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CardsPageModel } from '../model/useCardsPage';

const DRAFTS_SHOWN = 12;

/** Cards the assistant wrote, waiting for a yes. */
export function DraftsPanel({ vm }: { vm: CardsPageModel }) {
  const ref = useRef<HTMLElement>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (vm.showDrafts) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [vm.showDrafts]);
  if (vm.drafts.length === 0) return null;
  const shown = all ? vm.drafts : vm.drafts.slice(0, DRAFTS_SHOWN);
  const ids = vm.drafts.map((card) => card.id);

  return (
    <Panel ref={ref} className="border-primary/30">
      <CardHeader
        icon={WandSparkles}
        title={`Onay bekleyen ${vm.drafts.length} kart`}
        description="Asistanın yazdığı taslaklar. Onayladığın kart tekrar sırasına girer; istemediğini sil, eksiğini düzelt."
        actions={
          <>
            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => vm.deleteDrafts(ids)}>
              Hepsini sil
            </Button>
            <Button size="sm" variant="secondary" icon={Check} onClick={() => vm.approveDrafts(ids)}>
              Hepsini onayla
            </Button>
          </>
        }
      />
      <ul className="divide-y divide-border border-t border-border">
        {shown.map((card) => (
          <li key={card.id} className="flex items-start gap-3 px-4 py-4">
            <div className="min-w-0 flex-1">
              <CardContent card={card} revealed compact />
              <p className="mt-2 text-xs text-fg-muted">
                {[card.courseLabel, card.topicTitle].filter(Boolean).join(' › ') || 'Konusuz'} · {CARD_SOURCE_LABELS[card.source]}
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              <IconButton icon={Check} size="sm" label="Onayla" onClick={() => vm.approveDrafts([card.id])} />
              <IconButton icon={PencilLine} size="sm" label="Düzenle" onClick={() => vm.openEditor(card)} />
              <IconButton icon={Trash2} size="sm" label="Sil" onClick={() => vm.deleteDrafts([card.id])} />
            </div>
          </li>
        ))}
      </ul>
      {vm.drafts.length > DRAFTS_SHOWN && !all ? (
        <div className="border-t border-border px-4 py-3 text-center">
          <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
            {vm.drafts.length - DRAFTS_SHOWN} taslak daha göster
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}

/** Cards forgotten again and again: worth another way of asking. */
export function LeechPanel({ vm }: { vm: CardsPageModel }) {
  if (vm.leeches.length === 0) return null;
  return (
    <Panel>
      <CardHeader
        icon={TriangleAlert}
        title="Sık unutulan kartlar"
        description={`${LEECH_LAPSES} ve daha fazla kez takıldın: kart muhtemelen çok karmaşık. Yeniden yazdır, ikiye böl ya da sil — aynı soruyu tekrar tekrar sormaktan iyidir.`}
      />
      <ul className="divide-y divide-border border-t border-border">
        {vm.leeches.slice(0, 8).map((card: Card) => (
          <li key={card.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-sm text-fg">
                <CardLine>{cardQuestion(card)}</CardLine>
              </p>
              <p className="mt-0.5 flex items-center gap-2 text-xs text-fg-muted">
                {card.topicTitle ?? 'Konusuz'} <CardTypeBadge type={card.cardType} />
              </p>
            </div>
            <Badge tone="danger">{card.schedule.lapses} kez takıldın</Badge>
            <div className="flex flex-wrap gap-1">
              {isRepairable(card) ? (
                <>
                  <Button size="sm" variant="secondary" icon={WandSparkles} onClick={() => vm.repairCard(card, 'rewrite')}>
                    Yeniden yaz
                  </Button>
                  <Button size="sm" variant="ghost" icon={Scissors} onClick={() => vm.repairCard(card, 'split')}>
                    İkiye böl
                  </Button>
                </>
              ) : null}
              <IconButton icon={Sparkles} size="sm" label="Asistana sor" onClick={() => vm.askAbout(card)} />
              <OutsideAiButton text={CARD_ASK_TEXT} refs={{ kind: 'card', id: card.id }} needs="files" iconOnly />
              <IconButton icon={PencilLine} size="sm" label="Düzenle" onClick={() => vm.openEditor(card)} />
              <IconButton icon={RotateCcw} size="sm" label="Baştan öğren" onClick={() => void vm.resetCards([card.id])} />
              <IconButton icon={Trash2} size="sm" label="Sil" onClick={() => vm.removeCards([card.id])} />
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
