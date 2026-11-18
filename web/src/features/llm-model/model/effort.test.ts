import { describe, expect, it } from 'vitest';
import { effortView, stepLabel } from './effort';

const gpt5mini = { reasoning: { mode: 'levels' as const, efforts: ['minimal', 'low', 'medium', 'high'] as const, defaultEffort: 'medium' as const } };
const claude = { reasoning: { mode: 'toggle' as const, efforts: ['none', 'medium'] as const, defaultEffort: 'medium' as const } };

describe('effortView', () => {
  it('shows only the levels the model takes, resting on its own default', () => {
    const view = effortView({ reasoning: { ...gpt5mini.reasoning, efforts: [...gpt5mini.reasoning.efforts] } }, null);
    expect(view.steps?.map((step) => step.label)).toEqual(['En az', 'Düşük', 'Orta', 'Yüksek']);
    expect(view.shown).toBe('medium');
    expect(view.source).toBe('model');
  });

  it('moves a level the model does not take to the nearest, and says so', () => {
    const view = effortView({ reasoning: { ...gpt5mini.reasoning, efforts: [...gpt5mini.reasoning.efforts] } }, 'max');
    expect(view.shown).toBe('high');
    expect(view.movedFrom).toBe('max');
    expect(view.source).toBe('own');
  });

  it('a conversation without its own level follows Settings', () => {
    const view = effortView({ reasoning: { ...gpt5mini.reasoning, efforts: [...gpt5mini.reasoning.efforts] } }, null, 'low');
    expect(view.shown).toBe('low');
    expect(view.source).toBe('inherited');
  });

  it('an on/off model reads Kapalı / Açık', () => {
    const view = effortView({ reasoning: { ...claude.reasoning, efforts: [...claude.reasoning.efforts] } }, 'xhigh');
    expect(view.steps?.map((step) => step.label)).toEqual(['Kapalı', 'Açık']);
    expect(stepLabel(view, view.shown)).toBe('Açık');
    expect(view.movedFrom).toBeNull();
  });

  it('a model that does not think, or decides by itself, offers no slider', () => {
    expect(effortView({ reasoning: null }, 'high').steps).toBeNull();
    expect(effortView({ reasoning: { mode: 'fixed', efforts: [], defaultEffort: null } }, null).unavailable).toMatch(/kendisi karar verir/);
  });

  it('a model the catalogue does not list gets the usual scale', () => {
    const view = effortView(undefined, null);
    expect(view.unknownModel).toBe(true);
    expect(view.steps?.map((step) => step.value)).toEqual(['none', 'low', 'medium', 'high']);
  });
});
