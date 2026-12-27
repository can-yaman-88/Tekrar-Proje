// The look of Tekrar in one file: colours, type sizes, spacing, corner.
//
// Both apps take them from here: the site turns this into CSS variables
// (`npm run renkler` in web/, checked by palette.test.ts there), the phone app
// can import the file with the rest of _shared. Change a colour here, nowhere
// else. "Petrol" is the student's own pick (Dec 27, 2026).
//
// Rules the screens follow:
// - `accent` only on the main button, the selected section and progress; one
//   main button a screen.
// - `warn` is the one colour for warnings, errors and deletions.
// - Course colours only as a thin strip, a dot or a progress bar, always with
//   the course's name beside them.
// - Two text colours: `text` and `textSecondary`. Nothing fainter carries words.

export interface SchemeColors {
  /** The page behind the cards. */
  ground: string;
  card: string;
  /** A quieter fill inside a card: chips, tracks, table heads. */
  cardMuted: string;
  /** Under the pointer. */
  cardHover: string;
  line: string;
  /** Edges of controls, seen without any words: at least 3:1. */
  lineStrong: string;
  text: string;
  textSecondary: string;
  accent: string;
  accentHover: string;
  /** Behind accent-coloured words. */
  accentMuted: string;
  /** Words on the accent and on `warn`. */
  onAccent: string;
  warn: string;
  warnHover: string;
  warnMuted: string;
}

export const PETROL: { light: SchemeColors; dark: SchemeColors } = {
  light: {
    ground: '#F3F7F5',
    card: '#FFFFFF',
    cardMuted: '#E8EFEC',
    cardHover: '#EEF4F1',
    line: '#D3DDD9',
    lineStrong: '#7F938D',
    text: '#12211E',
    textSecondary: '#50615C',
    accent: '#0B6B61',
    accentHover: '#085850',
    accentMuted: '#DCEDE9',
    onAccent: '#FFFFFF',
    warn: '#A93A18',
    warnHover: '#8F2F12',
    warnMuted: '#F9E8E1',
  },
  dark: {
    ground: '#0D1513',
    card: '#14201D',
    cardMuted: '#1C2B27',
    cardHover: '#192622',
    line: '#2E413B',
    lineStrong: '#5E756E',
    text: '#E8F1EE',
    textSecondary: '#9DB0AA',
    accent: '#5FD0BF',
    accentHover: '#82DDCF',
    accentMuted: '#17352F',
    onAccent: '#0D1513',
    warn: '#FF9F7A',
    warnHover: '#FFB598',
    warnMuted: '#3B2118',
  },
};

export interface CourseColor {
  name: string;
  light: string;
  dark: string;
}

/**
 * A course keeps the `light` value in courses.color_hex, on every device; a
 * dark screen draws its `dark` partner. Order matters: it is the order new
 * courses get their colours in.
 */
export const COURSE_COLORS: readonly CourseColor[] = [
  { name: 'Mavi', light: '#2F5FC4', dark: '#86A8F2' },
  { name: 'Kehribar', light: '#8F6400', dark: '#E0B44C' },
  { name: 'Mor', light: '#7A4CC2', dark: '#B79AF0' },
  { name: 'Yeşil', light: '#3B7D2A', dark: '#8CCB76' },
  { name: 'Fuşya', light: '#B23A7F', dark: '#EE93C4' },
  { name: 'Gök', light: '#1B7FA6', dark: '#6CC4E4' },
  { name: 'Zeytin', light: '#6B7018', dark: '#C3C765' },
  { name: 'Arduvaz', light: '#56617A', dark: '#A7B3CE' },
  { name: 'Şarap', light: '#8C3A4A', dark: '#E89BA7' },
  { name: 'Çivit', light: '#4A3FA8', dark: '#9C95F0' },
];

/** The six colours courses had before the palette, and the ones they turn into. */
const EARLIER: Readonly<Record<string, string>> = {
  '#3451D1': 'Mavi',
  '#0F8B8D': 'Gök',
  '#C0582F': 'Kehribar',
  '#7B4FD6': 'Mor',
  '#2E8B3E': 'Yeşil',
  '#B8367A': 'Fuşya',
};

function hueAndSaturation(hex: string): { hue: number; saturation: number } {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const spread = max - Math.min(r, g, b);
  if (spread === 0) return { hue: 0, saturation: 0 };
  const turn = max === r ? ((g - b) / spread + 6) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  return { hue: turn * 60, saturation: spread / max };
}

/**
 * Which of COURSE_COLORS a stored colour is: itself, the one an earlier colour
 * became, or, for a colour from anywhere else, the nearest in hue.
 */
export function courseColorIndex(hex: string): number {
  const wanted = hex.toUpperCase();
  const known = COURSE_COLORS.findIndex((color) => color.light === wanted || color.name === EARLIER[wanted]);
  if (known >= 0) return known;
  if (!/^#[0-9A-F]{6}$/.test(wanted)) return 0;
  const { hue, saturation } = hueAndSaturation(wanted);
  const grey = COURSE_COLORS.findIndex((color) => color.name === 'Arduvaz');
  if (saturation < 0.15) return grey;
  let best = 0;
  let distance = Infinity;
  COURSE_COLORS.forEach((color, index) => {
    if (index === grey) return;
    const gap = Math.abs(hueAndSaturation(color.light).hue - hue);
    const around = Math.min(gap, 360 - gap);
    if (around < distance) {
      best = index;
      distance = around;
    }
  });
  return best;
}

/** The only five text sizes, in px; nothing is smaller than the first. */
export const TYPE_SIZES = { caption: 13, body: 15, lead: 18, title: 21, display: 25 } as const;
/** Corner of cards and buttons. */
export const CORNER = 10;
/** Inside a card, between cards, between sections. */
export const SPACE = { card: 16, betweenCards: 12, betweenSections: 24 } as const;
/** The smallest thing a finger is asked to press. */
export const TOUCH = 44;
export const FONT = 'IBM Plex Sans';
