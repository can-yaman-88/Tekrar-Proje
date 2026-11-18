import { parseWikiLinks } from '@domain/note-links';
import { describe, expect, it } from 'vitest';
import { pageOfHeading, quoteFromPdf } from './quote';

const FILE = 'f1c00000-0000-4000-8000-000000000003';

describe('quoteFromPdf', () => {
  it('quotes the words and links the page back', () => {
    const quote = quoteFromPdf('Carnot çev-\nrimi tersi-\nnirdir.\n  İkinci satır', { id: FILE, title: 'Ders 5 [slayt]' }, 12);
    expect(quote).toBe(`> Carnot çevrimi tersinirdir. İkinci satır\n> — [[file:${FILE}#s=12|Ders 5 slayt s. 12]]`);
    const link = parseWikiLinks(quote)[0];
    expect(link?.kind).toBe('file');
    expect(link?.target).toBe(FILE);
    expect(pageOfHeading(link?.heading ?? null)).toBe(12);
  });
  it('a heading that is no page is none', () => {
    expect(pageOfHeading('Verim')).toBeNull();
    expect(pageOfHeading(null)).toBeNull();
  });
});
