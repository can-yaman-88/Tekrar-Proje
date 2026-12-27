import { SyllabusFindingsSchema } from '@contracts/syllabus.contract';
import { describe, expect, it } from 'vitest';
import { approvedFrom, countLabel, draftFromFindings, rowProblem } from './review-draft';

const TODAY = '2027-02-01';
const findings = SyllabusFindingsSchema.parse({
  exams: [
    { kind: 'final', title: 'Final', date: null },
    { kind: 'midterm', title: 'Vize 1', date: '2027-03-10', weightPercent: 30, topicWeeks: [1, 2, 3] },
  ],
  deadlines: [
    { kind: 'project', title: 'Proje raporu', date: '2027-04-18', estimated: true },
    { kind: 'homework', title: 'Ödev 1', date: '2027-01-20' },
    { kind: 'homework', title: 'Ödev 2', date: '2027-02-15' },
  ],
});

describe('izlenceden bulunanların listesi', () => {
  it('yakından uzağa dizer; tarihsiz ve geçmiş olan işaretsiz gelir', () => {
    const draft = draftFromFindings(findings, TODAY);
    expect(draft.exams.map((row) => [row.title, row.include, row.note])).toEqual([
      ['Vize 1', true, null],
      ['Final', false, 'no-date'],
    ]);
    expect(draft.deadlines.map((row) => [row.title, row.include, row.note, row.minutes])).toEqual([
      ['Ödev 1', false, 'past', '120'],
      ['Ödev 2', true, null, '120'],
      ['Proje raporu', true, 'estimated', '300'],
    ]);
  });

  it('yalnız işaretlileri, düzeltildikleri gibi yazar', () => {
    const draft = draftFromFindings(findings, TODAY);
    draft.deadlines[1] = { ...draft.deadlines[1]!, title: ' Ödev 2 (grup) ', date: '2027-02-17', minutes: '90' };
    expect(approvedFrom(draft)).toEqual({
      exams: [{ kind: 'midterm', title: 'Vize 1', date: '2027-03-10', weightPercent: 30, topicWeeks: [1, 2, 3] }],
      deadlines: [
        { title: 'Ödev 2 (grup)', date: '2027-02-17', minutes: 90 },
        { title: 'Proje raporu', date: '2027-04-18', minutes: 300 },
      ],
    });
  });

  it('işaretli satır eksikken yazmaz, nedenini söyler', () => {
    const draft = draftFromFindings(findings, TODAY);
    draft.exams[1] = { ...draft.exams[1]!, include: true };
    expect(rowProblem(draft.exams[1])).toContain('Tarihini yaz');
    expect(approvedFrom(draft)).toBeNull();
    expect(rowProblem({ ...draft.deadlines[1]!, minutes: '3' })).toContain('Süre');
  });

  it('hiçbiri işaretli değilse boş liste yazar', () => {
    const draft = draftFromFindings(findings, TODAY);
    const none = { exams: draft.exams.map((row) => ({ ...row, include: false })), deadlines: draft.deadlines.map((row) => ({ ...row, include: false })) };
    expect(approvedFrom(none)).toEqual({ exams: [], deadlines: [] });
  });

  it('sayıyı söyler', () => {
    expect([countLabel(2, 3), countLabel(0, 1), countLabel(1, 0), countLabel(0, 0)]).toEqual(['3 teslim ve 2 sınav', '1 teslim', '1 sınav', null]);
  });
});
