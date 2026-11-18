// Math's constants, put right where the runtime got them wrong.
//
// The Supabase edge runtime (seen in v1.74.3, Deno 2.1.4) starts with five of
// Math's constants rounded to whole numbers: Math.E is 2, Math.LN2 is 0,
// Math.LN10 is 2, Math.LOG2E is 1, Math.LOG10E is 0. fontkit divides by
// Math.LN2 when it writes a font subset, so every PDF the assistant set
// ("Eklere kaydet", "Önizle") died with `"value" argument is out of bounds`.
// Plain Deno is fine, so the Docker tests never saw it.
//
// The constants themselves cannot be redefined (non-configurable), but the
// global `Math` can be replaced: by an object that inherits every method of
// the real one and carries the right constants. Where they are right already,
// importing this changes nothing.

const RIGHT = {
  E: 2.718281828459045,
  LN10: 2.302585092994046,
  LN2: 0.6931471805599453,
  LOG10E: 0.4342944819032518,
  LOG2E: 1.4426950408889634,
} as const;

type Constant = keyof typeof RIGHT;
const CONSTANTS = Object.keys(RIGHT) as Constant[];

/** The constants this runtime got wrong (empty where all is well). */
export function wrongMathConstants(math: Pick<Math, Constant> = Math): Constant[] {
  return CONSTANTS.filter((name) => !(Math.abs(math[name] - RIGHT[name]) < 1e-12));
}

/** A Math whose constants are right: every method inherited from `math`. */
export function mendedMath(math: Math): Math {
  const descriptors: PropertyDescriptorMap = {};
  for (const name of CONSTANTS) descriptors[name] = { value: RIGHT[name], writable: false, enumerable: false, configurable: false };
  return Object.create(math, descriptors) as Math;
}

if (wrongMathConstants().length > 0) {
  globalThis.Math = mendedMath(Math);
}
