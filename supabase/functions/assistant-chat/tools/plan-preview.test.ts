import { assertEquals } from 'jsr:@std/assert@1';
import { ThreadHandles } from '../handles.ts';
import type { StudentSnapshot } from '../snapshot.ts';
import { spellOutHandles } from './plan-preview.ts';

const TOPIC = '11111111-1111-4111-8111-111111111111';
const TASK = '22222222-2222-4222-8222-222222222222';
const COURSE = '33333333-3333-4333-8333-333333333333';
const CARD = '44444444-4444-4444-8444-444444444444';

const ctx = {
  handles: ThreadHandles.from({ K61: TOPIC, T48: TASK, D2: COURSE, C5: CARD }),
  snapshot: {
    context: {
      topics: [{ id: TOPIC, title: 'Properties of Pure Substances' }],
      tasks: [{ id: TASK, title: 'Tekrar: Reduction of Order' }],
      exams: [],
      courses: [{ id: COURSE, name: 'Thermodynamics' }],
    },
    courseCodes: new Map([[COURSE, 'ME202.A']]),
  } as unknown as StudentSnapshot,
};

Deno.test('plan isteğindeki asistan tutamaçları planlayıcıya adlarıyla gider', () => {
  assertEquals(
    spellOutHandles('[K61] bugün bitsin; gecikmiş T48 dahil D2 işleri çarşambaya', ctx),
    '"Properties of Pure Substances" bugün bitsin; gecikmiş "Tekrar: Reduction of Order" dahil "ME202.A" işleri çarşambaya',
  );
});

Deno.test('adı olmayan ya da bilinmeyen tutamaç planlayıcının kendi C/T/E kodu sanılmasın diye düşer', () => {
  assertEquals(spellOutHandles("C5'in ve T99'un tekrarını cumaya koy", ctx), "'in ve 'un tekrarını cumaya koy");
  // Course codes and chapter numbers are not handles.
  assertEquals(spellOutHandles('ME202.A ve CHEM-111, Chapter 4', ctx), 'ME202.A ve CHEM-111, Chapter 4');
});
