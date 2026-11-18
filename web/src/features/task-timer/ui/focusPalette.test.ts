import { useThemeStore } from '@shared/ui';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { FOCUS_PALETTE, FOCUS_PALETTE_NEON, type FocusPalette, focusPaletteFor, useFocusPalette, withAlpha } from './focusPalette';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  localStorage.clear();
  useThemeStore.setState({ preference: 'system', skin: 'classic', scheme: 'light' });
});

describe('focus palette', () => {
  it('is navy and cyan in the classic skin, green in neon', () => {
    expect(focusPaletteFor('classic')).toBe(FOCUS_PALETTE);
    expect(focusPaletteFor('classic').void).toBe('#010206');
    expect(focusPaletteFor('neon')).toBe(FOCUS_PALETTE_NEON);
    expect(focusPaletteFor('neon').neon).toBe('#39FF88');
    expect(focusPaletteFor('neon').accent).toBe('#2DE2E6');
  });

  it('follows a skin change while the timer is on screen', () => {
    const seen: FocusPalette[] = [];
    function Probe() {
      seen.push(useFocusPalette());
      return null;
    }
    const root = createRoot(document.createElement('div'));
    act(() => root.render(createElement(Probe)));
    act(() => useThemeStore.getState().setSkin('neon'));
    act(() => useThemeStore.getState().setSkin('classic'));
    expect(seen.at(0)).toBe(FOCUS_PALETTE);
    expect(seen).toContain(FOCUS_PALETTE_NEON);
    expect(seen.at(-1)).toBe(FOCUS_PALETTE);
    act(() => root.unmount());
  });

  it('writes a colour with alpha', () => {
    expect(withAlpha('#1396B4', 0.55)).toBe('rgba(19, 150, 180, 0.55)');
    expect(withAlpha('#010206', 2)).toBe('rgba(1, 2, 6, 1)');
  });
});
