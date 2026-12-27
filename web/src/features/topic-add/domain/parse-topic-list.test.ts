import scenario from '../../../../../scripts/deneme-sitesi/senaryo.json';
import { describe, expect, it } from 'vitest';
import { hasWeekLikeNumbers, MAX_TOPIC_LINES, parseTopicList, spreadOverWeeks, topicsPerWeekFor } from './parse-topic-list';

const short = (text: string, options = {}) => parseTopicList(text, options).lines.map((line) => [line.weekNumber, line.title, line.skip]);

describe('parseTopicList', () => {
  it('satır başında yazan haftayı okur', () => {
    expect(short('Hafta 1: Vektörler\nHafta 2 - Kuvvet sistemleri\n3. Hafta Denge\nWeek 4. Trusses\n5th week: Frames')).toEqual([
      [1, 'Vektörler', null],
      [2, 'Kuvvet sistemleri', null],
      [3, 'Denge', null],
      [4, 'Trusses', null],
      [5, 'Frames', null],
    ]);
  });

  it('hafta başlığının altındaki maddeleri o haftaya yazar', () => {
    expect(short('HAFTA 1\n- Vektörler\n• Birimler\n\nHAFTA 2-3\n* Moment')).toEqual([
      [1, 'Vektörler', null],
      [1, 'Birimler', null],
      [2, 'Moment', null],
    ]);
  });

  it('numaralı listeyi hafta sayar, istenirse saymaz', () => {
    const text = '1. Limits\n2. Derivatives\n2. Chain rule\n3) Integrals';
    expect(short(text)).toEqual([
      [1, 'Limits', null],
      [2, 'Derivatives', null],
      [2, 'Chain rule', null],
      [3, 'Integrals', null],
    ]);
    expect(short(text, { numbersAreWeeks: false }).map(([week]) => week)).toEqual([null, null, null, null]);
    expect(hasWeekLikeNumbers(text)).toBe(true);
    expect(hasWeekLikeNumbers('Hafta 1: Limits\nHafta 2: Türev')).toBe(false);
  });

  it('tablodan kopyalananı okur: başlık satırı ve tarih sütunu konu olmaz', () => {
    expect(short('Hafta\tTarih\tKonu\n1\t28.09.2026\tGiriş: temel kavramlar\tBölüm 1\n2\t5 Ekim\tIsı ve iş\tBölüm 2')).toEqual([
      [1, 'Giriş: temel kavramlar', null],
      [2, 'Isı ve iş', null],
    ]);
  });

  it('konunun içindeki sayıya dokunmaz', () => {
    expect(short('3 boyutlu gerilme\n2.1 Newton yasaları\n1. dereceden denklemler ve 2 değişken')).toEqual([
      [null, '3 boyutlu gerilme', null],
      [null, '2.1 Newton yasaları', null],
      [null, '1. dereceden denklemler ve 2 değişken', null],
    ]);
  });

  it('sınav, tatil ve tanıtım satırlarını işaretsiz getirir', () => {
    const skips = parseTopicList(
      ['Dersin tanıtımı', 'ARA SINAV', 'Midterm 1', 'MIDTERM EXAM', 'Cumhuriyet Bayramı', 'Spring Break', 'Final Sınavı', 'Final', 'Quiz 2', 'General review'].join('\n'),
    ).lines.map((line) => line.skip);
    expect(skips).toEqual(['intro', 'event', 'event', 'event', 'event', 'event', 'event', 'event', 'event', 'event']);
  });

  it('adı sınava benzeyen konuyu konu sayar', () => {
    expect(short('Final value theorem\nTekrarlı integraller\nIntroduction to thermodynamics\nQuizlerde çıkan sayma yöntemleri').map(([, , skip]) => skip)).toEqual([null, null, null, null]);
  });

  it('derste olan ya da listede iki kez geçen konuyu ayırır', () => {
    expect(short('Vektörler\nDENGE\nVEKTÖRLER\nIşık', { existingTitles: ['Denge', 'ışık'] })).toEqual([
      [null, 'Vektörler', null],
      [null, 'DENGE', 'duplicate'],
      [null, 'VEKTÖRLER', 'duplicate'],
      [null, 'Işık', 'duplicate'],
    ]);
  });

  it('beş arkadaşlık denemenin listeleri haftalarıyla okunur, sınav haftası ayrılır', () => {
    const lists = scenario.dersler.flatMap((course) => (course.konular ? [parseTopicList(course.konular.join('\n'))] : []));
    expect(lists.map((list) => list.weeks)).toEqual(['written', 'written', 'written']);
    expect(lists.map((list) => list.lines.filter((line) => line.skip === null).length)).toEqual([9, 8, 6]);
    expect(lists[0]?.lines.find((line) => line.skip === 'event')?.weekNumber).toBe(7);
    expect(lists[1]?.lines[1]).toEqual({ title: 'Koşullu ifadeler', weekNumber: 2, skip: null });
  });

  it('boş metin, yalnız tarih ve çok uzun liste', () => {
    expect(short('')).toEqual([]);
    expect(short('28.09.2026\n---\n12')).toEqual([]);
    const long = parseTopicList(Array.from({ length: MAX_TOPIC_LINES + 5 }, (_, index) => `Konu ${'abcdefghij'[index % 10]}${index}x`).join('\n'));
    expect(long.lines).toHaveLength(MAX_TOPIC_LINES);
    expect(long.truncated).toBe(true);
  });
});

describe('haftalara dağıtma', () => {
  it('sırayla yerleştirir, eklenmeyeni saymaz', () => {
    const rows = [true, false, true, true, true].map((include) => ({ include, weekNumber: null as number | null }));
    expect(spreadOverWeeks(rows, 2, (row) => row.include).map((row) => row.weekNumber)).toEqual([1, null, 1, 2, 2]);
  });

  it('döneme sığacak kadar konu verir', () => {
    expect([1, 14, 15, 40].map((count) => topicsPerWeekFor(count))).toEqual([1, 1, 2, 3]);
  });
});
