import { describe, expect, it } from 'vitest';
import { draftFiles, draftLink } from './attachment-drafts';

const target = { topicId: 'topic-1', taskId: 'task-1' };
const file = (name: string, type: string, size = 1024) => new File([new Uint8Array(size)], name, { type });

describe('ek taslakları', () => {
  it('desteklenen dosyaları adlandırıp yüklemeye hazırlar', () => {
    const { attachments, rejected } = draftFiles(
      [file('Hafta_3 problemleri.pdf', 'application/pdf'), file('tahta.jpg', 'image/jpeg')],
      target,
    );
    expect(rejected).toEqual([]);
    expect(attachments.map((a) => [a.title, a.mimeType, a.taskId])).toEqual([
      ['Hafta 3 problemleri', 'application/pdf', 'task-1'],
      ['tahta', 'image/jpeg', 'task-1'],
    ]);
    expect(new Set(attachments.map((a) => a.id)).size).toBe(2);
  });

  it('tür ya da boyut uymayanı söyler, gerisini ekler', () => {
    const big = file('kitap.pdf', 'application/pdf', 21 * 1024 * 1024);
    const { attachments, rejected } = draftFiles(
      [file('video.mp4', 'video/mp4'), big, file('not.png', 'image/png')],
      target,
    );
    expect(rejected).toEqual([
      { name: 'video.mp4', reason: 'unsupported' },
      { name: 'kitap.pdf', reason: 'too_big' },
    ]);
    expect(attachments).toHaveLength(1);
  });

  it('tarayıcı türü söylemezse dosya adına bakar', () => {
    const { attachments } = draftFiles([file('slayt.PDF', '')], target);
    expect(attachments[0]?.mimeType).toBe('application/pdf');
  });

  it('adı boş linke sayfanın ya da sitenin adını verir', () => {
    expect(draftLink('https://tr.wikipedia.org/wiki/Gauss_yasası', '', null, target).title).toBe(
      'Vikipedi · Gauss yasası',
    );
    expect(draftLink('https://youtu.be/abc', '', 'Elektrik Alan', target).title).toBe('Elektrik Alan');
    expect(draftLink('https://youtu.be/abc', 'Benim adım', 'Elektrik Alan', target).title).toBe('Benim adım');
  });
});
