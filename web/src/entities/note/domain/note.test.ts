import type { QuizArtifact } from '@contracts/assistant.contract';
import { describe, expect, it } from 'vitest';
import {
  answerAsNote,
  isStudyNote,
  matchesNote,
  notePlaceColor,
  notePlaceKey,
  notePlaceName,
  notePreview,
  noteSnippet,
  noteTitleFrom,
  placeOfNote,
  plainNoteText,
  quizNotesAsMarkdown,
} from './note';

describe('a note\'s place', () => {
  const course = { courseId: 'c1', courseName: 'Termodinamik', courseColor: '#f00', topicTitle: 'Carnot', projectId: null };
  const project = {
    courseId: null,
    courseName: null,
    courseColor: null,
    topicTitle: null,
    projectId: 'p1',
    projectTitle: 'Uygulama',
    projectColor: '#0f0',
    projectPageTitle: 'Giriş akışı',
  };

  it('reads as a course and topic, a project and page, or Genel', () => {
    expect(placeOfNote(course)).toBe('Termodinamik › Carnot');
    expect(placeOfNote({ ...course, topicTitle: null })).toBe('Termodinamik · dersin geneli');
    expect(placeOfNote(project)).toBe('Uygulama › Giriş akışı');
    expect(placeOfNote({ ...project, projectPageTitle: null })).toBe('Uygulama · projenin geneli');
    expect(placeOfNote({ courseName: null, topicTitle: null })).toBe('Genel');
  });

  it('one level up: the course, the project, or general — with its name and colour', () => {
    expect([notePlaceKey(course), notePlaceName(course), notePlaceColor(course)]).toEqual(['c1', 'Termodinamik', '#f00']);
    expect([notePlaceKey(project), notePlaceName(project), notePlaceColor(project)]).toEqual(['project:p1', 'Uygulama', '#0f0']);
    expect(notePlaceKey({ courseId: null, projectId: null })).toBe('general');
  });

  it('a project\'s note is not the study assistant\'s', () => {
    expect(isStudyNote(course)).toBe(true);
    expect(isStudyNote(project)).toBe(false);
  });
});

describe('answerAsNote', () => {
  const TOPIC = 'd1c00000-0000-4000-8000-000000000001';
  const TASK = 'e1c00000-0000-4000-8000-000000000009';
  const FILE = 'f1c00000-0000-4000-8000-000000000003';
  it('a handle becomes a link into the knowledge base; a web source a link, listed at the end', () => {
    const note = answerAsNote('[K4] konusunda verim $1 - T_C/T_H$ olur [W1]. Tekrar [K4] ve [T9]; bkz. [E3], [N2], [M1], [T7].', [
      { ref: 'K4', kind: 'topic', targetId: TOPIC, label: 'Carnot çevrimi', url: null },
      { ref: 'W1', kind: 'web', targetId: null, label: 'Wikipedia: Carnot', url: 'https://tr.wikipedia.org/wiki/Carnot' },
      { ref: 'T9', kind: 'task', targetId: TASK, label: 'Soru [3] | zor', url: null },
      { ref: 'E3', kind: 'attachment', targetId: FILE, label: 'odev4.pdf', url: null },
      { ref: 'N2', kind: 'note', targetId: 'n', label: 'Entropi #özet', url: null },
      { ref: 'M1', kind: 'memory', targetId: 'm', label: 'Sabahları çalışır', url: null },
    ]);
    expect(note).toContain(`[[topic:${TOPIC}|Carnot çevrimi]] konusunda verim $1 - T_C/T_H$ olur [Wikipedia: Carnot](https://tr.wikipedia.org/wiki/Carnot).`);
    expect(note).toContain(`[[task:${TASK}|Soru 3 zor]]`);
    expect(note).toContain(`[[file:${FILE}|odev4.pdf]]`);
    expect(note).toContain('[[Entropi özet]]');
    expect(note).toContain('**Sabahları çalışır**');
    expect(note).toContain('[T7]');
    expect(note.match(/### Kaynaklar/g)).toHaveLength(1);
    expect(note.trimEnd().endsWith('- [Wikipedia: Carnot](https://tr.wikipedia.org/wiki/Carnot)')).toBe(true);
  });

  it('an answer without sources stays as it was written', () => {
    expect(answerAsNote('## Özet\n\n- bir\n- iki', [])).toBe('## Özet\n\n- bir\n- iki');
  });
});

describe('noteTitleFrom', () => {
  it('takes the first heading, else the first sentence', () => {
    expect(noteTitleFrom('Giriş.\n\n## Carnot verimi\n\nMetin')).toBe('Carnot verimi');
    expect(noteTitleFrom('Verim **iki sıcaklığa** bağlıdır. Başka bir cümle.')).toBe('Verim iki sıcaklığa bağlıdır.');
    expect(noteTitleFrom('   ', 'Asistanın cevabı')).toBe('Asistanın cevabı');
  });

  it('a long first sentence is cut short', () => {
    expect(noteTitleFrom('a'.repeat(200)).length).toBeLessThanOrEqual(80);
  });
});

describe('finding notes', () => {
  const note = { title: 'Carnot verimi', body: 'Sıcaklıklar **Kelvin** cinsinden yazılır; Celsius yanlış sonuç verir.', courseName: 'Termodinamik', topicTitle: 'Carnot', taskTitle: null };

  it('matches every word in the title, the text or the place, Turkish letters folded', () => {
    expect(matchesNote(note, 'kelvin termo')).toBe(true);
    expect(matchesNote(note, 'SICAKLIK')).toBe(true);
    expect(matchesNote(note, 'entropi')).toBe(false);
  });

  it('the line the word was found on, without Markdown', () => {
    expect(noteSnippet(note.body, 'celsius')).toContain('Celsius yanlış sonuç verir.');
    expect(noteSnippet(note.body, 'carnot')).toBeNull();
  });

  it('a preview is plain words', () => {
    expect(notePreview('## Başlık\n\n- **kalın** madde\n- [bağlantı](https://x.y)')).toBe('Başlık kalın madde bağlantı');
  });

  it('a preview keeps formulas whole and never cuts one in half', () => {
    expect(notePreview('Verim $\\eta = 1 - \\frac{T_C}{T_H}$ ve **Kelvin**')).toBe('Verim $\\eta = 1 - \\frac{T_C}{T_H}$ ve Kelvin');
    const cut = notePreview(`${'a '.repeat(30)}$\\frac{T_C}{T_H}$ son`, 70);
    expect(cut).not.toContain('$\\frac');
    expect(cut.endsWith('…')).toBe(true);
  });

  it('a first heading that repeats the title is left out of the preview', () => {
    expect(notePreview('## Carnot verimi\n\nMetin burada.', 160, 'Carnot verimi')).toBe('Metin burada.');
    expect(notePreview('## Başka başlık\n\nMetin.', 160, 'Carnot verimi')).toBe('Başka başlık Metin.');
  });

  it('a snippet takes a formula near the word whole', () => {
    const body = `${'x '.repeat(60)}önce $\\frac{T_C}{T_H}$ celsius sonra`;
    expect(noteSnippet(body, 'celsius', 10)).toContain('$\\frac{T_C}{T_H}$');
  });
});

describe('quizNotesAsMarkdown', () => {
  const quiz: QuizArtifact = {
    kind: 'quiz',
    id: '00000000-0000-4000-8000-000000000001',
    mode: 'quiz',
    title: 'Carnot',
    taskId: null,
    parts: [],
    sequence: [],
    language: 'tr',
    savedAttachmentId: null,
    questions: [
      { id: 'q1', topicId: '00000000-0000-4000-8000-0000000000aa', letter: null, prompt: 'Verim?', choices: ['%25', '%50'], answerIndex: 1, answer: '%50', explanation: '1 - 300/600.' },
      { id: 'q2', topicId: '00000000-0000-4000-8000-0000000000aa', letter: null, prompt: 'Notsuz soru', choices: [], answerIndex: null, answer: 'x', explanation: '' },
    ],
    result: {
      correct: 0,
      total: 2,
      byTopic: [],
      finishedAt: '2026-10-21T10:00:00Z',
      answers: [{ questionId: 'q1', choiceIndex: 0, selfCorrect: null, correct: false }],
      recorded: 'none',
      dailyLogId: null,
    },
  };

  it('only the noted questions, each with the answer given, the key and the note', () => {
    const markdown = quizNotesAsMarkdown(quiz, [{ questionId: 'q1', body: 'Kelvin’e çevirmeyi unuttum\nikinci satır' }]);
    expect(markdown).toContain('Sonuç: **0/2** doğru.');
    expect(markdown).toContain('## Soru 1');
    expect(markdown).toContain('Cevabım: A işaretledim — yanlış.');
    expect(markdown).toContain('**Doğru cevap:** B) %50');
    expect(markdown).toContain('> **Notum:** Kelvin’e çevirmeyi unuttum\n> ikinci satır');
    expect(markdown).not.toContain('Notsuz soru');
  });
});

describe('plainNoteText with links and callouts', () => {
  it('a link reads as its words, a callout without its mark', () => {
    expect(plainNoteText('Bkz. [[Carnot|verim]] ve [[topic:d1c00000-0000-4000-8000-000000000001|Gauss]].\n\n> [!ipucu]- Kısa yol\n> Kelvin')).toBe('Bkz. verim ve Gauss. Kısa yol Kelvin');
  });
});

describe('plainNoteText of Not merkezi marks', () => {
  it('blanks, block ids and to-do boxes read as words', () => {
    expect(plainNoteText('Verim {{$\\eta$}} ve {{c2::Kelvin::birim}}. ^abc\n- [ ] Ödev @yarın')).toBe('Verim $\\eta$ ve Kelvin. Ödev @yarın');
  });
});

describe('answerAsNote with permanent MCP handles', () => {
  it('turns permanent [Kb3f91a2c] and [T3c4d5e6f] handles into UUID row links', () => {
    const topicId = 'b3f91a2c-0000-4000-8000-000000000001';
    const taskId = '3c4d5e6f-0000-4000-8000-000000000002';
    const out = answerAsNote('Önce [Kb3f91a2c] konusuna bak, sonra [T3c4d5e6f] görevini çöz.', [
      { ref: 'Kb3f91a2c', kind: 'topic', targetId: topicId, label: 'Carnot', url: null },
      { ref: 'T3c4d5e6f', kind: 'task', targetId: taskId, label: 'Carnot quiz', url: null },
    ]);
    expect(out).toBe(`Önce [[topic:${topicId}|Carnot]] konusuna bak, sonra [[task:${taskId}|Carnot quiz]] görevini çöz.`);
  });
});
