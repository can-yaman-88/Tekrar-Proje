import type { PastExamKind, PastExamStatus, PastQuestionKind } from '@contracts/past-exam.contract';
import { PAST_EXAM_KIND_LABELS } from '@contracts/past-exam.contract';

/** A past exam file of the library and what its analysis found. */
export interface PastPaper {
  attachmentId: string;
  /** The file's own name in the library. */
  title: string;
  courseId: string | null;
  courseLabel: string | null;
  mimeType: string | null;
  storagePath: string | null;
  noHandwriting: boolean;
  createdAt: string;
  /** Null until it was first sent for analysis. */
  analysis: PaperAnalysis | null;
}

export interface PaperAnalysis {
  label: string | null;
  examKind: PastExamKind | null;
  examYear: number | null;
  status: PastExamStatus;
  error: string | null;
  method: 'text' | 'ocr' | null;
  pages: number | null;
  questionCount: number;
  startedAt: string | null;
  analyzedAt: string | null;
}

export interface PastQuestion {
  id: string;
  attachmentId: string;
  position: number;
  number: string;
  body: string;
  points: number | null;
  kind: PastQuestionKind;
  topicId: string | null;
  topicTitle: string | null;
  concepts: string[];
  page: number | null;
}

/** "2023 Vize 1" — the name the student or the paper gave it, else the file's. */
export function paperName(paper: Pick<PastPaper, 'title' | 'analysis'>): string {
  return paper.analysis?.label?.trim() || paper.title;
}

/** "Vize · 2023", or nothing when neither is known. */
export function paperMeta(paper: Pick<PastPaper, 'analysis'>): string | null {
  const parts = [
    paper.analysis?.examKind ? PAST_EXAM_KIND_LABELS[paper.analysis.examKind] : null,
    paper.analysis?.examYear ? String(paper.analysis.examYear) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** A paper whose analysis is under way: the page asks again until it is done. */
export const isAnalyzing = (paper: Pick<PastPaper, 'analysis'>): boolean =>
  paper.analysis?.status === 'running' || paper.analysis?.status === 'pending';

/** "Soru 3a" as the paper numbers it. */
export const questionLabel = (question: Pick<PastQuestion, 'number'>): string => `Soru ${question.number}`;

/** The first line of a question, for chips and lists. */
export function questionPreview(body: string, max = 140): string {
  const line = body
    .replace(/\$\$[\s\S]*?\$\$/g, '[formül]')
    .replace(/[#*_>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
