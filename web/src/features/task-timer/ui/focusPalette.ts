import { useThemeStore, type ThemeSkin } from '@shared/ui';

/**
 * The full-screen timer's colours. It draws them itself (on a portal and a
 * canvas, outside the page's CSS), so the theme picks the palette here.
 */
export interface FocusPalette {
  /** The ground. */
  void: string;
  panel: string;
  /** The digits, the menu and most of the light. */
  neon: string;
  neonDim: string;
  /** The grid. */
  line: string;
  /** Streak heads and the inner glow of the digits. */
  glow: string;
  /** A few streaks in a second hue. */
  accent: string;
  /** The darkest light: far streaks and the corner glow. */
  deep: string;
  /** Past the estimate. */
  warn: string;
  danger: string;
}

/**
 * Focus Timer's own colours, taken a step toward black for the full screen:
 * nearly black navy, one cyan and its dimmer blues.
 */
export const FOCUS_PALETTE: FocusPalette = {
  void: '#010206',
  panel: '#060B18',
  neon: '#1396B4',
  neonDim: '#3E7C9B',
  line: '#143A58',
  glow: '#7CC3D2',
  accent: '#7CC3D2',
  deep: '#092F4B',
  warn: '#C48C3A',
  danger: '#D9665B',
};

/** The neon skin's: nearly black green, the app's #39ff88 and its dimmer greens, cyan for a few streaks. */
export const FOCUS_PALETTE_NEON: FocusPalette = {
  void: '#010502',
  panel: '#04110A',
  neon: '#39FF88',
  neonDim: '#2A8F56',
  line: '#0F3D24',
  glow: '#A6FFC9',
  accent: '#2DE2E6',
  deep: '#0A3A22',
  warn: '#F2C94C',
  danger: '#FF5C7C',
};

export const focusPaletteFor = (skin: ThemeSkin): FocusPalette => (skin === 'neon' ? FOCUS_PALETTE_NEON : FOCUS_PALETTE);

/** The palette for the skin showing now; a skin change re-renders with the new one. */
export function useFocusPalette(): FocusPalette {
  return focusPaletteFor(useThemeStore((s) => s.skin));
}

/** "#1396B4", 0.55 → "rgba(19, 150, 180, 0.55)". */
export function withAlpha(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${Math.max(0, Math.min(1, alpha))})`;
}
