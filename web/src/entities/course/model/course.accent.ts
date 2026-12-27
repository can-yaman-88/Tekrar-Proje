import { accentPalette, courseTone, paletteColorOf } from '@shared/ui';
import type { CourseRef } from '../domain/course';

/** The course's colour in the palette: the one it was given, else one that stays the same for its id. */
export function courseHex(course: CourseRef): string {
  if (course.colorHex) return paletteColorOf(course.colorHex);
  let hash = 0;
  for (let i = 0; i < course.id.length; i++) hash = (hash * 31 + course.id.charCodeAt(i)) | 0;
  return accentPalette[Math.abs(hash) % accentPalette.length] ?? accentPalette[0] ?? '#2F5FC4';
}

/** That colour as this screen draws it (a CSS variable: light and dark have their own). */
export const courseAccent = (course: CourseRef): string => courseTone(courseHex(course));
