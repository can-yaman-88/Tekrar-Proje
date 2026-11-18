export { pastExamRepository, type PaperChanges, type QuestionChanges } from './data/past-exam.repository';
export {
  analyzeCourse,
  byRecency,
  inNumber,
  suggestionsFor,
  type CourseAnalysis,
  type CourseTopicRef,
  type KindShare,
  type RecurringConcept,
  type Suggestion,
  type SuggestionAction,
  type TopicFrequency,
  type TopicSignals,
} from './domain/analysis';
export {
  isAnalyzing,
  paperMeta,
  paperName,
  questionLabel,
  questionPreview,
  type PaperAnalysis,
  type PastPaper,
  type PastQuestion,
} from './domain/past-exam';
export {
  pastExamKeys,
  useAddQuestion,
  useAnalyzePaper,
  usePastExamCourseTopics,
  usePastPapers,
  usePastQuestions,
  useRemoveAnalysis,
  useRemoveQuestion,
  useUpdatePaper,
  useUpdateQuestion,
} from './model/past-exam.queries';
