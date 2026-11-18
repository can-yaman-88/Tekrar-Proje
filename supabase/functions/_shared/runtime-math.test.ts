import { assert, assertEquals } from 'jsr:@std/assert@1';
import { mendedMath, wrongMathConstants } from './runtime-math.ts';

Deno.test('a runtime with Math constants rounded to integers is caught and mended', () => {
  // What the edge runtime v1.74.3 starts with.
  const broken = Object.create(Math, {
    E: { value: 2 },
    LN10: { value: 2 },
    LN2: { value: 0 },
    LOG10E: { value: 0 },
    LOG2E: { value: 1 },
  }) as Math;
  assertEquals(wrongMathConstants(broken), ['E', 'LN10', 'LN2', 'LOG10E', 'LOG2E']);
  const mended = mendedMath(broken);
  assertEquals(wrongMathConstants(mended), []);
  // fontkit's font directory: 9 tables → searchRange 128.
  assertEquals(Math.pow(2, Math.floor(mended.log(9) / mended.LN2)) * 16, 128);
  assertEquals(mended.floor(2.7), 2);
  assertEquals(mended.max(1, 5), 5);
  assert(mended.PI === Math.PI);
});

Deno.test('where the constants are right nothing is wrong', () => {
  assertEquals(wrongMathConstants(), []);
});
