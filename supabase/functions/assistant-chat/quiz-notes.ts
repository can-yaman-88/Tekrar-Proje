// A canvas quiz and the notes the student wrote on it while solving, as the
// model reads them (Z).
//
// "Notlarımı asistana sor" sends a quiz with every note the student left on
// its questions — where they got stuck, what they found they did not know —
// so one answer can go through all of them. The noted questions come first
// and whole: the question, its choices, the key and why, what the student
// marked, and their note. The rest of the quiz follows a line each, so "and
// the others?" has something to stand on.
import type { PointedQuizRow } from './snapshot.ts';

const LETTER = ['A', 'B', 'C', 'D', 'E', 'F'];
const MAX_PROMPT = 1_200;
const MAX_CHOICE = 300;
const MAX_EXPLANATION = 900;
const MAX_NOTE = 2_000;
const MAX_ONE_LINE = 160;

const flat = (text: string, max: number): string => {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

/** What the student did with a question, when the quiz says; null while it is not finished. */
function verdictOf(row: PointedQuizRow, questionId: string): string | null {
  const { quiz } = row;
  if (!quiz.result) return null;
  const question = quiz.questions.find((item) => item.id === questionId);
  const answer = quiz.result.answers.find((item) => item.questionId === questionId);
  if (!question || !answer) return 'boş bıraktı';
  if (question.choices.length > 0) {
    if (answer.choiceIndex === null) return 'boş bıraktı';
    return `${LETTER[answer.choiceIndex] ?? '?'} işaretledi — ${answer.correct ? 'doğru' : 'yanlış'}`;
  }
  if (answer.selfCorrect === null) return 'boş bıraktı';
  return answer.correct ? 'kendi değerlendirmesi: doğru' : 'kendi değerlendirmesi: yanlış';
}

/** The quiz's line in the prompt's <quiz> tag: how it went. */
export function quizStatus(row: PointedQuizRow): string {
  const { result } = row.quiz;
  return result ? `bitti, ${result.correct}/${result.total} doğru` : 'henüz bitirilmedi';
}

/**
 * The quiz as the model reads it. `topicHandle` names a question's topic by
 * the thread's handle (K…), so the answer can cite it.
 */
export function quizNotesText(row: PointedQuizRow, topicHandle: (topicId: string) => string): string {
  const { quiz } = row;
  const notes = new Map(row.notes.map((note) => [note.questionId, note.body]));
  const numbered = quiz.questions.map((question, index) => ({ question, number: index + 1 }));
  const full = notes.size > 0 ? numbered.filter(({ question }) => notes.has(question.id)) : numbered;
  const brief = notes.size > 0 ? numbered.filter(({ question }) => !notes.has(question.id)) : [];

  const lines = [
    quiz.result
      ? `Sınav bitti: ${quiz.result.correct}/${quiz.result.total} doğru.`
      : 'Sınav henüz bitirilmedi: öğrencinin cevapları kaydedilmedi. Cevaplamadığı bir sorunun cevabını o istemedikçe söyleme.',
    notes.size > 0
      ? `Öğrenci ${notes.size} soruya not yazdı (çözerken takıldığı, bilmediğini fark ettiği yerler):`
      : 'Öğrenci hiçbir soruya not yazmamış; sorular:',
  ];
  for (const { question, number } of full) {
    const verdict = verdictOf(row, question.id);
    lines.push('', `Soru ${number} (${topicHandle(question.topicId)})${verdict ? ` — öğrenci ${verdict}` : ''}`);
    lines.push(flat(question.prompt, MAX_PROMPT));
    question.choices.forEach((choice, index) => lines.push(`  ${LETTER[index] ?? '?'}) ${flat(choice, MAX_CHOICE)}`));
    const key = question.choices.length > 0 && question.answerIndex !== null ? `${LETTER[question.answerIndex] ?? '?'}) ` : '';
    lines.push(`Doğru cevap: ${key}${flat(question.answer, MAX_CHOICE * 2)}`);
    if (question.explanation.trim()) lines.push(`Açıklama: ${flat(question.explanation, MAX_EXPLANATION)}`);
    const note = notes.get(question.id);
    if (note) lines.push(`ÖĞRENCİNİN NOTU: ${flat(note, MAX_NOTE)}`);
  }
  if (brief.length > 0) {
    lines.push('', 'Not yazılmayan sorular:');
    for (const { question, number } of brief) {
      const verdict = verdictOf(row, question.id);
      lines.push(`Soru ${number} (${topicHandle(question.topicId)}): ${flat(question.prompt, MAX_ONE_LINE)}${verdict ? ` — ${verdict}` : ''}`);
    }
  }
  return lines.join('\n');
}
