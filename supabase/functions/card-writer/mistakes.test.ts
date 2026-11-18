import { assertEquals } from 'jsr:@std/assert@1';
import type { EngineeringCardsDraft } from '../_shared/contracts/cards.contract.ts';
import { cardForMistake, type MistakeRow, screenMistakes } from './mistakes.ts';

const row = (over: Partial<MistakeRow>): MistakeRow => ({
  id: 'm1',
  topicId: 't1',
  body: 'Gauss yüzeyinde açıyı kosinüs yerine sinüs aldım',
  concept: 'Akı',
  correction: null,
  resolved: false,
  judgedVague: false,
  topicTitle: 'Gauss yasası',
  courseLabel: 'FİZ102',
  ...over,
});

Deno.test('screenMistakes: closed, carded and vague entries never reach the writer', () => {
  const verdicts = screenMistakes(
    [
      row({ id: 'a' }),
      row({ id: 'b', resolved: true }),
      row({ id: 'c' }),
      row({ id: 'd', body: 'İntegralde zorlandım' }),
      row({ id: 'e', body: 'İntegralde zorlandım', correction: 'Kısmi integralde u: LIATE sırasında önce gelen' }),
    ],
    new Set(['c']),
  );
  assertEquals(verdicts.get('a'), { kind: 'write', ref: 'H1' });
  assertEquals(verdicts.get('b'), { kind: 'skip' });
  assertEquals(verdicts.get('c'), { kind: 'has_card' });
  assertEquals(verdicts.get('d'), { kind: 'vague' });
  // A vague sentence with its correction: the correction is the rule to ask.
  assertEquals(verdicts.get('e'), { kind: 'write', ref: 'H2' });
  // Judged too vague before: a bulk call trusts that, a single "Karta çevir" asks again.
  const judged = [row({ id: 'f', judgedVague: true })];
  assertEquals(screenMistakes(judged, new Set(), true).get('f'), { kind: 'vague' });
  assertEquals(screenMistakes(judged, new Set(), false).get('f'), { kind: 'write', ref: 'H1' });
});

type Draft = EngineeringCardsDraft['cards'][number];
const draft = (over: Partial<Draft>): Draft => ({
  ref: 'H1',
  eligible: true,
  cardType: 'trap_correction',
  front: 'Düzgün $\\vec E$ alanında, normali alanla $30^\\circ$ yapan $A$ yüzeyinden geçen akı nedir?',
  back: '**Doğru kural:** $\\Phi = EA\\cos\\theta$, θ alan ile yüzey NORMALİ arasındaki açı. **Neden:** akı normale düşen bileşenle ölçülür.',
  extra: null,
  ...over,
});

Deno.test('cardForMistake: a real question; the complaint or the topic name is refused', () => {
  const entry = row({});
  assertEquals(cardForMistake([draft({})], 'H1', entry)?.cardType, 'trap_correction');
  // Nothing for this entry: not written (it keeps waiting).
  assertEquals(cardForMistake([draft({ ref: 'H2' })], 'H1', entry), undefined);
  // Judged vague, or only the complaint back as a question, or the topic as the answer: no card.
  assertEquals(cardForMistake([draft({ eligible: false, front: '', back: '' })], 'H1', entry), null);
  assertEquals(cardForMistake([draft({ front: entry.body })], 'H1', entry), null);
  assertEquals(cardForMistake([draft({ back: 'Gauss yasası' })], 'H1', entry), null);
  // A writer's second try for the same entry is taken when the first fails.
  assertEquals(cardForMistake([draft({ back: 'Akı' }), draft({ cardType: 'cloze_boundary', front: '$\\Phi = EA\\,{{c1::\\cos\\theta}}$, θ normal ile alan arası', back: '**Sağlanmazsa:** akı yanlış çıkar.' })], 'H1', entry)?.kind, 'cloze');
});
