import type { StudyStyleChange } from '@entities/profile';

/** What the change of style did, in one line: which topics it touched, and that nothing was lost. */
export function changeText(name: string, { kept, started }: StudyStyleChange, reviewsOpen: boolean): string {
  return [
    `Çalışma düzenin artık “${name}”.`,
    kept > 0 ? `Bitirdiğin ${kept} konu bitmiş kaldı.` : null,
    started > 0
      ? `${started} konu bu düzende bitmiş sayılıyor${reviewsOpen ? ', ilk tekrarları önümüzdeki günlere yayıldı' : ''}.`
      : null,
  ]
    .filter(Boolean)
    .join(' ');
}
