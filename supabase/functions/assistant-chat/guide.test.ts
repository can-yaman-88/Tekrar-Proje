import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import type { IsoDate } from '../_shared/contracts/enums.contract.ts';
import { NO_SETUP_FACTS, setupProgress } from '../_shared/domain/setup-guide.ts';
import { buildGuidePrompt, type GuideSetup, guideThreadTitle, intentOf } from './guide.ts';

const setup = (hidden: string[]): GuideSetup => ({ progress: setupProgress(NO_SETUP_FACTS), aiKey: false, hidden });

Deno.test('Rehber okur: kurulum, rehber ve soru', () => {
  const prompt = buildGuidePrompt({
    today: '2026-12-14' as IsoDate,
    question: 'İzlencemi nereye yüklerim?',
    history: [],
    setup: setup(['mas']),
  });
  assert(prompt.includes('ilk kurulum (/hos-geldin): 0/5 adım yapıldı'));
  assert(prompt.includes('sıradaki adım: Derslerini ekle'));
  assert(prompt.includes('kendi anahtarı kayıtlı değil'));
  assert(prompt.includes('## Ayarlar'));
  assertFalse(prompt.includes('## MAS kokpiti'));
  assert(prompt.trimEnd().endsWith('<question>İzlencemi nereye yüklerim?</question>'));
});

Deno.test('sohbetin son turları sığdığı kadar girer', () => {
  const prompt = buildGuidePrompt({
    today: '2026-12-14' as IsoDate,
    question: 'Peki sonra?',
    history: [
      { role: 'user', content: 'Nereden başlamalıyım?', cards: [] },
      { role: 'assistant', content: 'Önce anahtarını ekle.', cards: [] },
    ],
    setup: setup([]),
  });
  assert(prompt.includes('CONVERSATION\nöğrenci: Nereden başlamalıyım?\nrehber: Önce anahtarını ekle.'));
});

Deno.test('Rehber sohbetleri başlığından tanınır', () => {
  assertEquals(guideThreadTitle('İzlence yükleme'), 'Rehber · İzlence yükleme');
  assertEquals(guideThreadTitle('Rehber: İzlence'), 'Rehber · İzlence');
  assertEquals(guideThreadTitle('  '), 'Rehber · Soru');
});

Deno.test('sohbet başladığı türde kalır', () => {
  assertEquals(intentOf([], 'guide'), 'guide');
  assertEquals(intentOf([{ role: 'user', intent: 'guide' }, { role: 'assistant', intent: 'guide' }], 'chat'), 'guide');
  assertEquals(intentOf([{ role: 'user', intent: 'chat' }], 'guide'), 'chat');
  assertEquals(intentOf([{ role: 'user', intent: 'chat' }], 'feynman'), 'feynman');
});
