import type { LibraryPlaces } from '@entities/attachment';
import { describe, expect, it } from 'vitest';
import { destinationFor, destinationLabel, draftUploads, GENERAL, newAttachmentOf, newLinkOf } from './drafts';

const COURSE = '11111111-1111-4111-8111-111111111111';
const TOPIC = '22222222-2222-4222-8222-222222222222';
const EXAM = '33333333-3333-4333-8333-333333333333';
const places: LibraryPlaces = {
  courses: [{ id: COURSE, name: 'Fizik II', code: null, color: null }],
  topics: [{ id: TOPIC, courseId: COURSE, title: 'Gauss', week: 1, position: 0 }],
  exams: [{ id: EXAM, courseId: COURSE, title: 'Vize', date: '2026-10-25', topicIds: [TOPIC] }],
};

const pdf = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });

describe('draftUploads', () => {
  it('names each file, guesses its kind and leaves "el yazısı yok" unticked', () => {
    const { drafts, rejected } = draftUploads([pdf('Fizik_Vize_2023.pdf'), new File(['x'], 'notlar.docx', { type: 'application/msword' })]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ title: 'Fizik Vize 2023', category: 'exam', noHandwriting: false, mime: 'application/pdf' });
    expect(rejected).toEqual([{ name: 'notlar.docx', reason: 'unsupported' }]);
  });

  it('turns away an empty or a too big file', () => {
    expect(draftUploads([pdf('bos.pdf', 0)]).rejected[0]?.reason).toBe('unreadable');
    expect(draftUploads([pdf('dev.pdf', 21 * 1024 * 1024)]).rejected[0]?.reason).toBe('too_big');
  });
});

describe('destinations', () => {
  it('uploads into the folder on screen', () => {
    expect(destinationFor({ kind: 'topic', id: TOPIC }, places)).toEqual({ courseId: COURSE, topicId: TOPIC });
    expect(destinationFor({ kind: 'course', id: COURSE }, places)).toEqual({ courseId: COURSE, topicId: null });
    expect(destinationFor({ kind: 'exam', id: EXAM }, places)).toEqual({ courseId: COURSE, topicId: null });
    expect(destinationFor({ kind: 'starred' }, places)).toEqual(GENERAL);
  });

  it('names where a file goes', () => {
    expect(destinationLabel({ courseId: COURSE, topicId: TOPIC }, places)).toBe('Fizik II › Gauss');
    expect(destinationLabel({ courseId: COURSE, topicId: null }, places)).toBe('Fizik II (dersin geneli)');
    expect(destinationLabel(GENERAL, places)).toBe('Genel');
  });

  it('a topic file carries no course of its own; a course file carries its course', () => {
    const [draft] = draftUploads([pdf('Hafta 3 notlar.pdf')]).drafts;
    expect(newAttachmentOf({ ...draft!, noHandwriting: true }, { courseId: COURSE, topicId: TOPIC })).toMatchObject({
      topicId: TOPIC,
      courseId: null,
      category: 'lecture',
      noHandwriting: true,
    });
    expect(newAttachmentOf(draft!, { courseId: COURSE, topicId: null })).toMatchObject({ topicId: null, courseId: COURSE });
  });

  it('a link gets a name and a kind', () => {
    expect(newLinkOf('https://youtu.be/abc', '', null, GENERAL, null)).toMatchObject({ kind: 'link', title: 'YouTube · abc', category: 'lecture' });
  });
});
