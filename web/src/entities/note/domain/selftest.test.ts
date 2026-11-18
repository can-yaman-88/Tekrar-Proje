import { describe, expect, it } from 'vitest';
import { blankCount, blockOfSelection, cardTextOf, clozeCardsOf } from './selftest';

const BODY = ['# Carnot', '', 'Verim **iki** sıcaklığa bağlıdır: $\\eta = 1 - T_C/T_H$. ^verim', '', '- {{Kelvin}} kullanılır', '- {{Celsius}} değil', '', '> [!soru]- Neden?', '> Mutlak sıfır.'].join('\n');

describe('self-test helpers', () => {
  it('finds the block a rendered selection was made in', () => {
    expect(blockOfSelection(BODY, 'Verim iki sıcaklığa')?.index).toBe(1);
    expect(blockOfSelection(BODY, 'Mutlak sıfır')?.kind).toBe('quote');
    expect(blockOfSelection(BODY, 'x')).toBeNull();
  });

  it('a block as a card reads without its marks', () => {
    const quote = blockOfSelection(BODY, 'Mutlak')!;
    expect(cardTextOf(quote)).toBe('Neden?\nMutlak sıfır.');
    expect(cardTextOf(blockOfSelection(BODY, 'Verim')!)).toBe('Verim **iki** sıcaklığa bağlıdır: $\\eta = 1 - T_C/T_H$.');
  });

  it('every block with blanks makes one cloze card', () => {
    expect(clozeCardsOf(BODY)).toEqual([{ blockIndex: 2, text: '- {{c1::Kelvin}} kullanılır\n- {{c2::Celsius}} değil', blanks: 2 }]);
    expect(blankCount(BODY)).toBe(2);
  });
});
