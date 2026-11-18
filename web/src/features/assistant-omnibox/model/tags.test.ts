import { removeRefTag, replaceRefTags } from '@domain/ref-tags';
import type { MentionOption } from '@entities/assistant';
import { describe, expect, it } from 'vitest';
import { labelsToTags, tagRefs } from './tags';

const option = (kind: MentionOption['kind'], id: string, label: string, tag?: string): MentionOption => ({
  kind,
  id,
  label,
  detail: '',
  group: '',
  ...(tag ? { tag } : {}),
});

describe('tagRefs', () => {
  it('numbers each kind on its own, after the tags already given', () => {
    const tagged = tagRefs(
      [option('task', 'a', 'Ödev 3'), option('topic', 'b', 'Carnot'), option('task', 'c', 'Tekrar')],
      [option('task', 'x', 'Eski', 'T1')],
    );
    expect(tagged.map((ref) => ref.tag)).toEqual(['T2', 'K1', 'T3']);
  });

  it('keeps a tag a ref already has, unless it is taken', () => {
    const tagged = tagRefs([option('task', 'a', 'Ödev', 'T4'), option('task', 'b', 'Tekrar', 'T4')]);
    expect(tagged.map((ref) => ref.tag)).toEqual(['T4', 'T5']);
  });
});

describe('labelsToTags', () => {
  it('swaps a full name, quoted or not, for its tag', () => {
    const refs = [option('attachment', 'a', 'Vize 2023.pdf', 'E1'), option('topic', 'b', 'Carnot Çevrimi', 'K1')];
    expect(labelsToTags('"Vize 2023.pdf" dosyasını özetle', refs)).toBe('E1 dosyasını özetle');
    expect(labelsToTags('Carnot Çevrimi konusunda nereden başlamalıyım?', refs)).toBe('K1 konusunda nereden başlamalıyım?');
  });

  it('takes the longer name first', () => {
    const refs = [option('topic', 'a', 'Carnot', 'K1'), option('topic', 'b', 'Carnot Çevrimi', 'K2')];
    expect(labelsToTags('Carnot Çevrimi ve Carnot', refs)).toBe('K2 ve K1');
  });
});

describe('ref tags (shared with the assistant)', () => {
  const handles: Record<string, string> = { a: 'T4', b: 'T1', c: 'K7' };
  const refs = [
    { kind: 'task' as const, id: 'a', tag: 'T1' },
    { kind: 'task' as const, id: 'b', tag: 'T2' },
    { kind: 'topic' as const, id: 'c', tag: 'K1' },
  ];

  it('swaps every tag at once, suffixes kept, longer numbers left alone', () => {
    expect(replaceRefTags("T1'i T2'nin yerine koy, K1 için T12 değil", refs, (ref) => handles[ref.id] ?? null)).toBe(
      "T4'i T1'nin yerine koy, K7 için T12 değil",
    );
  });

  it('leaves a text without tagged refs as it is', () => {
    expect(replaceRefTags('T1 nerede?', [{ kind: 'task', id: 'a' }], () => 'T9')).toBe('T1 nerede?');
  });

  it('takes a removed chip’s tag out of the sentence', () => {
    expect(removeRefTag("T1'i ve T2'yi cumaya al", 'T1')).toBe("ve T2'yi cumaya al");
    expect(removeRefTag('T12 kalsın', 'T1')).toBe('T12 kalsın');
  });
});
