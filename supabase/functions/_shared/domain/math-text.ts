// Formulas as a model writes them into JSON, made whole again.
//
// The writers answer in JSON. A model that puts "\frac" into a JSON string
// without doubling the backslash gets a form feed and "rac": \f is one of
// JSON's own escapes, like \b, \n, \r and \t. The rest of the command survives
// as text, so "\frac{1}{2}" arrives as "␌rac{1}{2}" and the screen shows
// "rac12"; "\times" becomes a tab and "imes", "\neq" a line break and "eq".
// The same model sometimes doubles once too often, and "\\frac" reads as a
// line break followed by the word "frac". Here both become the command they
// started as.
//
// Screens also meet \( … \) and \[ … \], which models like and Markdown math
// does not know: they become $ … $ and $$ … $$.

/** Commands that start with the letter a JSON escape swallows, by that letter. */
const SWALLOWED: Record<'b' | 'f' | 'n' | 'r' | 't', ReadonlySet<string>> = {
  b: new Set([
    'beta', 'bar', 'binom', 'bf', 'begin', 'big', 'bigl', 'bigr', 'bigg', 'biggl', 'biggr', 'bigcup', 'bigcap',
    'bigoplus', 'bigotimes', 'bigvee', 'bigwedge', 'bullet', 'backslash', 'bmod', 'boxed', 'bot', 'because',
    'boldsymbol', 'bm', 'breve', 'bowtie', 'blacksquare', 'bigtriangleup', 'bigstar', 'bra', 'braket',
  ]),
  f: new Set(['frac', 'forall', 'flat', 'frown', 'footnotesize', 'fbox']),
  n: new Set([
    'nabla', 'ne', 'neq', 'nu', 'not', 'neg', 'notin', 'ni', 'newline', 'nleq', 'ngeq', 'nless', 'ngtr', 'nexists',
    'nmid', 'nparallel', 'nsubseteq', 'nsupseteq', 'natural', 'nearrow', 'nwarrow', 'nolimits', 'normalsize',
    'nonumber', 'nleftarrow', 'nrightarrow', 'nLeftarrow', 'nRightarrow', 'nsim', 'ncong', 'nprec', 'nsucc',
  ]),
  r: new Set([
    'rho', 'right', 'rightarrow', 'rangle', 'rfloor', 'rceil', 'rvert', 'rVert', 'rbrace', 'rbrack', 'rightleftharpoons',
    'rightharpoonup', 'rightharpoondown', 'rightleftarrows', 'rightrightarrows', 'rm', 'restriction', 'rtimes', 'ref',
  ]),
  t: new Set([
    'theta', 'times', 'text', 'textbf', 'textit', 'textrm', 'textsf', 'texttt', 'textnormal', 'textstyle', 'tau',
    'tan', 'tanh', 'to', 'tfrac', 'tilde', 'triangle', 'triangleq', 'top', 'therefore', 'tiny', 'tbinom', 'thinspace',
    'triangleleft', 'triangleright', 'twoheadrightarrow', 'textdegree', 'textcelsius', 'tag', 'tt',
  ]),
};

/** The JSON escapes a LaTeX command can fall into, and the letter each one ate. */
const ESCAPE_LETTER: Record<string, 'b' | 'f' | 'n' | 'r' | 't'> = {
  '\u0008': 'b',
  '\u000C': 'f',
  '\n': 'n',
  '\r': 'r',
  '\t': 't',
};

/** Common commands: "\\frac" inside math is a backslash doubled once too often, not a line break. */
const KNOWN_COMMANDS = new Set([
  ...SWALLOWED.b, ...SWALLOWED.f, ...SWALLOWED.n, ...SWALLOWED.r, ...SWALLOWED.t,
  'alpha', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'vartheta', 'iota', 'kappa', 'lambda', 'mu',
  'xi', 'pi', 'varpi', 'sigma', 'varsigma', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega',
  'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Upsilon', 'Phi', 'Psi', 'Omega',
  'sqrt', 'sum', 'prod', 'int', 'iint', 'iiint', 'oint', 'lim', 'log', 'ln', 'exp', 'sin', 'cos', 'sec', 'csc', 'cot',
  'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'max', 'min', 'sup', 'inf', 'det', 'dim', 'deg', 'gcd',
  'cdot', 'cdots', 'ldots', 'dots', 'vdots', 'ddots', 'pm', 'mp', 'div', 'le', 'leq', 'ge', 'geq', 'approx', 'equiv',
  'sim', 'simeq', 'cong', 'propto', 'infty', 'partial', 'in', 'subset', 'subseteq', 'supset', 'supseteq', 'cup', 'cap',
  'setminus', 'exists', 'emptyset', 'varnothing', 'angle', 'perp', 'parallel', 'circ', 'prime', 'hbar', 'ell',
  'langle', 'lfloor', 'lceil', 'lvert', 'lVert', 'left', 'middle', 'leftarrow', 'Leftarrow', 'Rightarrow',
  'Leftrightarrow', 'leftrightarrow', 'iff', 'implies', 'mapsto', 'uparrow', 'downarrow', 'mathrm', 'mathbf',
  'mathit', 'mathbb', 'mathcal', 'mathsf', 'operatorname', 'hat', 'vec', 'dot', 'ddot', 'overline', 'underline',
  'overrightarrow', 'widehat', 'widetilde', 'underbrace', 'overbrace', 'quad', 'qquad', 'dfrac', 'cfrac', 'end',
  'displaystyle', 'mathring', 'oplus', 'otimes', 'wedge', 'vee', 'land', 'lor', 'ast', 'star', 'degree', 'cancel',
  'xrightarrow', 'xleftarrow', 'ce', 'pu', 'vert', 'Vert', 'mid', 'll', 'gg', 'sim', 'odot', 'square', 'checkmark',
]);

/** The letters starting at `at`: a command's name. */
function lettersAt(text: string, at: number): string {
  const letters = /[A-Za-z]+/y;
  letters.lastIndex = at;
  return letters.exec(text)?.[0] ?? '';
}

/**
 * Where math is in a text: $…$, $$…$$, \(…\) and \[…\], outside `code`.
 * Returns, for every character, whether it sits inside math.
 */
function mathMask(text: string): boolean[] {
  const mask = new Array<boolean>(text.length).fill(false);
  let i = 0;
  let open: '$' | '$$' | '\\(' | '\\[' | null = null;
  let fence = false;
  while (i < text.length) {
    // Fenced code and inline code hold no math.
    if (open === null && (i === 0 || text[i - 1] === '\n') && /^\s*(```|~~~)/.test(text.slice(i, i + 12))) {
      fence = !fence;
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    if (fence) {
      i++;
      continue;
    }
    const char = text[i]!;
    if (open === null && char === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i) {
        i = close + 1;
        continue;
      }
    }
    if (char === '\\' && text[i + 1] === '$') {
      if (open !== null) mask[i] = mask[i + 1] = true;
      i += 2;
      continue;
    }
    if (open === null) {
      if (text.startsWith('$$', i)) open = '$$';
      else if (char === '$') open = '$';
      else if (text.startsWith('\\(', i)) open = '\\(';
      else if (text.startsWith('\\[', i)) open = '\\[';
      if (open !== null) {
        i += open.length;
        continue;
      }
      i++;
      continue;
    }
    const close = open === '\\(' ? '\\)' : open === '\\[' ? '\\]' : open;
    if (text.startsWith(close, i)) {
      i += close.length;
      open = null;
      continue;
    }
    mask[i] = true;
    i++;
  }
  return mask;
}

/**
 * Puts back the LaTeX commands a JSON string swallowed: a control character
 * where "\f", "\b", "\t", "\r" or "\n" stood, followed by the rest of a known
 * command. Form feeds and backspaces never belong in text, so they go back
 * wherever they are; tabs and carriage returns only before a known command;
 * line breaks only inside math, where "\n" + "eq" cannot be a new line.
 * Inside math, "\\frac" (a backslash doubled once too often) becomes "\frac".
 */
export function repairLatexEscapes(text: string): string {
  // The common case — nothing to repair — costs one scan.
  // eslint-disable-next-line no-control-regex
  if (!/[\u0008\u000C\t\r\n]|\\\\[A-Za-z]/.test(text)) return text;
  const mask = mathMask(text);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    const letter = ESCAPE_LETTER[char];
    if (letter !== undefined) {
      const run = lettersAt(text, i + 1);
      const name = letter + run;
      const known = SWALLOWED[letter].has(name);
      // A form feed or a backspace is never text. A tab, a carriage return or a line break only before a
      // command — inside math, or for a tab or carriage return a long one ("\times"; "\to" could be a tab and "o").
      const repair = letter === 'f' || letter === 'b' || (known && (mask[i] === true || (letter !== 'n' && name.length >= 4)));
      if (repair) {
        out += `\\${letter}`;
        continue;
      }
      out += char;
      continue;
    }
    if (char === '\\' && text[i + 1] === '\\' && mask[i] === true) {
      const run = lettersAt(text, i + 2);
      if (KNOWN_COMMANDS.has(run)) {
        out += '\\';
        i++;
        continue;
      }
    }
    out += char;
  }
  return out;
}

/**
 * \( … \) → $ … $ and \[ … \] → $$ … $$, outside code. A \[ that opens a line
 * becomes a display block on lines of its own; inside a sentence it stays inline.
 */
export function normalizeMathDelimiters(text: string): string {
  if (!text.includes('\\(') && !text.includes('\\[')) return text;
  let out = '';
  let i = 0;
  let fence = false;
  while (i < text.length) {
    if ((i === 0 || text[i - 1] === '\n') && /^\s*(```|~~~)/.test(text.slice(i, i + 12))) {
      fence = !fence;
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? text.length : end + 1;
      out += text.slice(i, stop);
      i = stop;
      continue;
    }
    const char = text[i]!;
    if (fence) {
      out += char;
      i++;
      continue;
    }
    if (char === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i) {
        out += text.slice(i, close + 1);
        i = close + 1;
        continue;
      }
    }
    if (char === '\\' && (text[i + 1] === '(' || text[i + 1] === '[')) {
      const display = text[i + 1] === '[';
      const closer = display ? '\\]' : '\\)';
      const close = text.indexOf(closer, i + 2);
      if (close > i + 2) {
        const body = text.slice(i + 2, close).trim();
        const lineStart = out.lastIndexOf('\n') + 1;
        const ownLine = display && out.slice(lineStart).trim() === '';
        if (ownLine) {
          out = `${out.slice(0, lineStart)}$$\n${body}\n$$`;
        } else {
          out += display ? `$$${body}$$` : `$${body}$`;
        }
        i = close + 2;
        continue;
      }
    }
    out += char;
    i++;
  }
  return out;
}

/** Both: what a screen or a PDF does with a model's Markdown before reading its math. */
export function prepareMathText(text: string): string {
  return normalizeMathDelimiters(repairLatexEscapes(text));
}

/** Every string in a parsed JSON value, repaired (repairLatexEscapes). */
export function repairLatexInJson<T>(value: T): T {
  if (typeof value === 'string') return repairLatexEscapes(value) as T;
  if (Array.isArray(value)) return value.map((item) => repairLatexInJson(item)) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = repairLatexInJson(item);
    return out as T;
  }
  return value;
}

/**
 * JSON text with backslashes JSON does not allow — "\(", "\sqrt", "\underline"
 * from a model that wrote LaTeX without escaping it — doubled, so it parses.
 * Valid escapes are left alone; "\u" counts only before four hex digits.
 */
export function escapeStrayBackslashes(json: string): string {
  return json.replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (escape, rest: string) =>
    /^(u[0-9a-fA-F]{4}|["\\/bfnrt])$/.test(rest) ? escape : `\\\\${rest}`,
  );
}
