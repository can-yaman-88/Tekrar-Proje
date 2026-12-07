import { CARD_TYPE_LABELS, type CardType } from '@contracts/cards.contract';
import { useId } from 'react';

const HINTS: Record<CardType, string> = {
  first_step: 'bir problem: hangi yöntem, ilk adım?',
  cloze_boundary: 'formülün kritik terimi ya da geçerlilik koşulu boşlukta',
  sanity_check: 'uç durumda sistem ne yapar, birim ne?',
  trap_correction: 'bir tuzak; arkada doğru kural ve nedeni',
  quiz_variant: 'yanlış yapılan sorunun şıksız, sayıları değişmiş ikizi',
  situation_action: 'durum → ne yapılır / nasıl yapılır · olası hata',
};

export interface CardTypeSelectProps {
  value: CardType | null;
  onChange: (type: CardType | null) => void;
  /** The types this kind of card can be: a boundary card is a cloze, the rest are not. */
  options: readonly CardType[];
}

/** What an engineering card asks — its badge on the front; "Düz kart" for a plain one. */
export function CardTypeSelect({ value, onChange, options }: CardTypeSelectProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-fg">
        Kart tipi
      </label>
      <select
        id={id}
        value={value ?? ''}
        onChange={(event) => onChange((event.target.value || null) as CardType | null)}
        className="h-10 rounded-lg border border-border bg-surface px-3 text-[15px] text-fg shadow-soft hover:border-border-strong focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary-muted focus-visible:outline-none"
      >
        <option value="">Düz kart (tanım, bilgi)</option>
        {options.map((type) => (
          <option key={type} value={type}>
            {CARD_TYPE_LABELS[type]} — {HINTS[type]}
          </option>
        ))}
      </select>
    </div>
  );
}
