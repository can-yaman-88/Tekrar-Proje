import { assertEquals } from 'jsr:@std/assert@1';
import { documentTopicIds } from './materials.ts';

const tasks = [
  { id: 'task-quiz', topicId: 'topic-roots' },
  { id: 'task-other', topicId: 'topic-gone' },
];
const base = {
  named: [] as string[],
  taskId: null as string | null,
  tasks,
  pastQuestionTopics: [] as (string | null)[],
  pointed: [] as { kind: string; id: string }[],
  known: (id: string) => id !== 'topic-gone',
  limit: 4,
};

Deno.test('adımın andığı konular önce gelir', () => {
  assertEquals(documentTopicIds({ ...base, named: ['topic-a', 'topic-b'], taskId: 'task-quiz' }), ['topic-a', 'topic-b']);
});

Deno.test('konu anılmadıysa belge, yazıldığı görevin konusundadır ("T1 için sınav")', () => {
  assertEquals(documentTopicIds({ ...base, taskId: 'task-quiz' }), ['topic-roots']);
});

Deno.test('görev de yoksa: seçilen sınav sorularının, sonra öğrencinin @ ile andıklarının konuları', () => {
  assertEquals(documentTopicIds({ ...base, pastQuestionTopics: [null, 'topic-q', 'topic-q'] }), ['topic-q']);
  assertEquals(
    documentTopicIds({ ...base, pointed: [{ kind: 'task', id: 'task-quiz' }, { kind: 'topic', id: 'topic-k' }, { kind: 'course', id: 'c1' }] }),
    ['topic-roots', 'topic-k'],
  );
});

Deno.test('bilinmeyen konu sayılmaz; hiçbir şey yoksa boş döner', () => {
  assertEquals(documentTopicIds({ ...base, taskId: 'task-other' }), []);
  assertEquals(documentTopicIds({ ...base, named: ['topic-gone'] }), []);
  assertEquals(documentTopicIds(base), []);
});
