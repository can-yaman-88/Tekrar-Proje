/** Whether a text has a formula to draw — $…$ or $$…$$, once math-text.ts has turned \( \) and \[ \] into them. */
export const hasMath = (text: string): boolean => /\$|\\\(|\\\[/.test(text);
