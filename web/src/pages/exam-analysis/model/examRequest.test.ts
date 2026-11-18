import { describe, expect, it } from 'vitest';
import { examRequestText, joinTr } from './useExamAnalysisPage';

describe('the question for the assistant', () => {
  it('names the picked questions by the tags the composer gives them', () => {
    expect(joinTr(['Q1'])).toBe('Q1');
    expect(joinTr(['Q1', 'Q2', 'Q3'])).toBe('Q1, Q2 ve Q3');
    expect(examRequestText(3, 6, 'print', 'same')).toBe(
      'Q1, Q2 ve Q3 sorularıma benzer 6 soruluk yazdırılabilir bir deneme sınavı (puanlarıyla ve cevap anahtarıyla) hazırla: aynı konular, aynı tarz ve zorluk. Soruları kopyalama; yeni verilerle yaz.',
    );
  });
  it('one question, solved on the canvas, a little harder', () => {
    expect(examRequestText(1, 3, 'quiz', 'harder')).toBe(
      'Q1 soruma benzer 3 soruluk bir mini sınav (burada çözeceğim) hazırla: aynı konular ve tarz, ama biraz daha zor. Soruları kopyalama; yeni verilerle yaz.',
    );
  });
});
