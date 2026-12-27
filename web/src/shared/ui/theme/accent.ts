import { COURSE_COLORS, courseColorIndex } from '@domain/palette';

/** The colours a course can be given: what courses.color_hex holds, on every device. */
export const accentPalette: readonly string[] = COURSE_COLORS.map((color) => color.light);

/** Their names, for a picker: a colour alone says nothing to a screen reader. */
export const accentNames: readonly string[] = COURSE_COLORS.map((color) => color.name);

/** The palette's own colour for a stored one; colours from before the palette find their partner. */
export const paletteColorOf = (hex: string): string => accentPalette[courseColorIndex(hex)] ?? hex;

/**
 * A stored colour as it is drawn: the light screen's or the dark screen's,
 * whichever is on (renkler.css). For a thin strip, a dot or a progress bar,
 * with the course's name beside it; never for words or a large fill.
 */
export const courseTone = (hex: string): string => `var(--ders-${courseColorIndex(hex) + 1})`;
