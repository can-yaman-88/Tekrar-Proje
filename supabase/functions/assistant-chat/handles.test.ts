import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import { ThreadHandles } from './handles.ts';

const TASK = '3f2c9a1e-7b4d-4c1a-9e8f-0a1b2c3d4e5f';
const TOPIC = '9a1b2c3d-4e5f-4a6b-8c7d-1e2f3a4b5c6d';
const OTHER = 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e';

Deno.test('sohbetin tuttuğu tutamaç yeni cevapta da aynı satırı gösterir', () => {
  const handles = ThreadHandles.from({ T12: TASK, K3: TOPIC });
  assertEquals(handles.of('T', TASK), 'T12');
  assertEquals(handles.of('K', TOPIC), 'K3');
  assertFalse(handles.changed, 'bilinen satır yeni tutamaç üretmez');
});

Deno.test('yeni satır kendi türünün bir sonraki numarasını alır', () => {
  const handles = ThreadHandles.from({ T12: TASK, T2: TOPIC });
  assertEquals(handles.of('T', OTHER), 'T13');
  assertEquals(handles.of('K', OTHER), 'K1');
  assert(handles.changed);
  assertEquals(handles.toStored(), { T12: TASK, T2: TOPIC, T13: OTHER, K1: OTHER });
});

Deno.test('bozuk kayıtlar okunurken bırakılır', () => {
  const handles = ThreadHandles.from({ T1: 'T1', W1: TASK, K0: TOPIC, K2: TOPIC, D1: 42 });
  assertEquals(handles.toStored(), { K2: TOPIC });
  assertEquals(ThreadHandles.from(null).toStored(), {});
  assertEquals(ThreadHandles.from(['T1']).toStored(), {});
});

Deno.test('tutamaç yalnızca istenen türden bir satırı çözer', () => {
  const handles = ThreadHandles.from({ T1: TASK, K1: TOPIC });
  assertEquals(handles.idOf('T1', 'T'), TASK);
  assertEquals(handles.idOf('[t1]', 'T'), TASK, 'köşeli parantez ve küçük harf tolere edilir');
  assertEquals(handles.idOf('K1', 'T'), null, 'görev alanına konu tutamacı yazılırsa bulunmaz');
  assertEquals(handles.idOf('T99', 'T'), null, 'uydurulan tutamaç bulunmaz');
  assertEquals(handles.idOf(TASK, 'T'), null, 'çıplak uuid tutamaç değildir');
  assertEquals(handles.idOf(null), null);
  assertEquals(handles.idsOf(['T1', 'T1', 'K1', 'T7'], 'T'), { ids: [TASK], unknown: 2 });
});

Deno.test('check-in işlemleri yapı gezilerek gerçek id\'lere çevrilir', () => {
  const handles = ThreadHandles.from({ T1: TASK, D1: OTHER });
  const resolved = handles.resolve({
    taskReschedules: [{ taskId: 'T1', dueInDays: 2 }],
    courseHolds: [{ courseIds: ['D1', 'D9'], mode: 'pause' }],
    priorities: [{ taskId: 'T5', urgent: true }],
  });
  assertEquals(resolved.taskReschedules[0]?.taskId, TASK);
  assertEquals(resolved.courseHolds[0]?.courseIds, [OTHER, 'D9']);
  assertEquals(resolved.priorities[0]?.taskId, 'T5', 'bilinmeyen tutamaç planlayıcı reddetsin diye olduğu gibi kalır');
});

Deno.test('bir tutamacın türü ve satırı okunur', () => {
  const handles = ThreadHandles.from({ H4: TASK });
  assertEquals(handles.kindOf('[H4]'), { prefix: 'H', id: TASK });
  assertEquals(handles.kindOf('H5'), null);
  assertEquals(handles.peek('H', TASK), 'H4');
  assertEquals(handles.peek('T', TASK), null);
});
