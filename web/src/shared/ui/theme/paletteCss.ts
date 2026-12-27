import { CORNER, COURSE_COLORS, PETROL, type SchemeColors, TYPE_SIZES } from '../../../../../supabase/functions/_shared/domain/palette.ts';

/** The palette's names → the site's CSS variables. Success is the accent and danger is the warning colour: one of each. */
const VARIABLES: readonly (readonly [string, keyof SchemeColors])[] = [
  ['background', 'ground'],
  ['surface', 'card'],
  ['surface-muted', 'cardMuted'],
  ['surface-hover', 'cardHover'],
  ['border', 'line'],
  ['border-strong', 'lineStrong'],
  ['fg', 'text'],
  ['fg-muted', 'textSecondary'],
  ['primary', 'accent'],
  ['primary-hover', 'accentHover'],
  ['primary-muted', 'accentMuted'],
  ['on-primary', 'onAccent'],
  ['success', 'accent'],
  ['success-muted', 'accentMuted'],
  ['warning', 'warn'],
  ['warning-muted', 'warnMuted'],
  ['danger', 'warn'],
  ['danger-hover', 'warnHover'],
  ['danger-muted', 'warnMuted'],
  ['skeleton', 'cardMuted'],
];

const lines = (scheme: 'light' | 'dark'): string =>
  [
    ...VARIABLES.map(([name, key]) => `  --${name}: ${PETROL[scheme][key].toLowerCase()};`),
    ...COURSE_COLORS.map((color, index) => `  --ders-${index + 1}: ${color[scheme].toLowerCase()};`),
  ].join('\n');

/** renkler.css, whole: written by `npm run renkler`, held to the palette by paletteCss.test.ts. */
export function paletteCss(): string {
  return `/* Written by \`npm run renkler\` from supabase/functions/_shared/domain/palette.ts. Do not edit. */
:root {
${lines('light')}
}

.dark {
${lines('dark')}
}

@theme {
  /* Five text sizes; nothing is smaller than the first. */
  --text-*: initial;
  --text-xs: ${TYPE_SIZES.caption}px;
  --text-xs--line-height: 1.4;
  --text-sm: ${TYPE_SIZES.body}px;
  --text-sm--line-height: 1.45;
  --text-lg: ${TYPE_SIZES.lead}px;
  --text-lg--line-height: 1.35;
  --text-xl: ${TYPE_SIZES.title}px;
  --text-xl--line-height: 1.3;
  --text-2xl: ${TYPE_SIZES.display}px;
  --text-2xl--line-height: 1.25;

  /* One corner for cards and buttons; what sits inside them is a step rounder than square. */
  --radius-md: 6px;
  --radius-lg: ${CORNER}px;
  --radius-xl: ${CORNER}px;
  --radius-2xl: ${CORNER}px;
  --radius-3xl: ${CORNER}px;
}
`;
}
