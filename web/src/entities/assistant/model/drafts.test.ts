import { beforeEach, describe, expect, it } from 'vitest';
import { clearAssistantDrafts, readComposerDraft, readQuizProgress, saveComposerDraft, saveQuizProgress } from './drafts';

const draft = (text: string) => ({ text, refs: [], intent: 'chat' as const, files: [] });

describe('assistant drafts', () => {
  beforeEach(() => clearAssistantDrafts());

  it('keeps each conversation’s unsent question, and forgets an empty box', () => {
    saveComposerDraft('new', draft('yarım soru'));
    saveComposerDraft('thread-1', draft('başka soru'));
    expect(readComposerDraft('new')?.text).toBe('yarım soru');
    expect(readComposerDraft('thread-1')?.text).toBe('başka soru');
    saveComposerDraft('new', draft('   '));
    expect(readComposerDraft('new')).toBeNull();
    saveComposerDraft('thread-1', null);
    expect(readComposerDraft('thread-1')).toBeNull();
  });

  it('survives in localStorage, and only the newest forty are kept', () => {
    for (let index = 0; index < 45; index++) saveComposerDraft(`thread-${index}`, draft(`soru ${index}`));
    const stored = JSON.parse(localStorage.getItem('tekrar.assistant.drafts') ?? '{}') as { state: { composer: Record<string, unknown> } };
    expect(Object.keys(stored.state.composer)).toHaveLength(40);
    expect(readComposerDraft('thread-44')?.text).toBe('soru 44');
  });

  it('keeps a half-solved quiz until it is sent', () => {
    saveQuizProgress('quiz-1', { index: 2, answers: { q1: { choiceIndex: 1, selfCorrect: null, revealed: false, openAnswer: '' } }, practice: false });
    expect(readQuizProgress('quiz-1')).toEqual({ index: 2, answers: { q1: { choiceIndex: 1, selfCorrect: null, revealed: false, openAnswer: '' } }, practice: false });
    saveQuizProgress('quiz-1', { index: 0, answers: {}, practice: false });
    expect(readQuizProgress('quiz-1')).toBeNull();
  });

  it('forgets everything on sign-out', () => {
    saveComposerDraft('new', draft('soru'));
    saveQuizProgress('quiz-1', { index: 1, answers: {}, practice: false });
    clearAssistantDrafts();
    expect(readComposerDraft('new')).toBeNull();
    expect(readQuizProgress('quiz-1')).toBeNull();
  });
});
