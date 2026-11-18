// LaTeX as plain Unicode, for the PDF: \frac{1}{2}mv^2 reads "1/2mv²"
// rather than a backslash soup. The screen renders the real thing (KaTeX);
// paper gets the closest a line of text can carry — fractions as a/b,
// scripts as sub- and superscript characters where Unicode has them.

const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ',
  vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ',
  rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ',
  psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ',
  Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', cong: '≅', propto: '∝', infty: '∞', partial: '∂', nabla: '∇',
  int: '∫', iint: '∬', iiint: '∭', oint: '∮', sum: '∑', prod: '∏', to: '→', rightarrow: '→', leftarrow: '←',
  Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', leftrightarrow: '↔', iff: '⇔', implies: '⇒',
  mapsto: '↦', uparrow: '↑', downarrow: '↓', in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆',
  supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖', forall: '∀', exists: '∃', emptyset: '∅',
  varnothing: '∅', angle: '∠', perp: '⊥', parallel: '∥', degree: '°', circ: '∘', bullet: '•', ldots: '…',
  cdots: '⋯', dots: '…', vdots: '⋮', ddots: '⋱', prime: '′', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', neg: '¬', land: '∧', lor: '∨',
  wedge: '∧', vee: '∨', oplus: '⊕', otimes: '⊗', star: '⋆', ast: '∗', aleph: 'ℵ', mid: '∣', vert: '|',
  Vert: '‖', backslash: '\\', percent: '%', '%': '%', '$': '$', '&': '&', '#': '#', '_': '_', '{': '{', '}': '}',
  ll: '≪', gg: '≫', triangle: '△', square: '□', checkmark: '✓', therefore: '∴', because: '∵',
};

/** Symbols that stand for a quantity: "\delta Q" is one product, δQ, not two words. */
const LETTERLIKE = new Set([
  ...'alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi omicron pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega'.split(' '),
  ...'Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega hbar ell partial nabla Re Im aleph'.split(' '),
]);

/** Words LaTeX sets upright: kept as words. */
const OPERATORS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln',
  'lg', 'exp', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'dim', 'ker', 'deg', 'gcd', 'arg', 'Pr',
]);
const SPACES: Record<string, string> = { ',': ' ', ';': ' ', ':': ' ', '!': '', ' ': ' ', quad: '  ', qquad: '    ' };
/** Commands that only size or style what follows: dropped, their argument kept. */
const IGNORED = new Set([
  'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr', 'displaystyle', 'textstyle',
  'scriptstyle', 'limits', 'nolimits', 'middle',
]);
const WRAPPERS = new Set([
  'text', 'textrm', 'textbf', 'textit', 'mathrm', 'mathbf', 'mathit', 'mathsf', 'mathtt', 'boldsymbol',
  'operatorname', 'mbox', 'textnormal', 'mathcal', 'mathbb', 'emph', 'underline', 'overline',
]);
const ACCENTS: Record<string, string> = { bar: '̄', hat: '̂', tilde: '̃', dot: '̇', ddot: '̈', vec: '⃗' };

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', '∘': '°', '°': '°', '′': '′',
};
const SUBSCRIPT: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎', a: 'ₐ', e: 'ₑ', o: 'ₒ', x: 'ₓ', h: 'ₕ',
  k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', p: 'ₚ', s: 'ₛ', t: 'ₜ',
};

/** One braced group, or one token, starting at `at`; returns it and where it ended. */
function readArgument(tex: string, at: number): { body: string; end: number } {
  let i = at;
  while (tex[i] === ' ') i++;
  if (tex[i] === '{') {
    let depth = 0;
    for (let j = i; j < tex.length; j++) {
      if (tex[j] === '\\') {
        j++;
        continue;
      }
      if (tex[j] === '{') depth++;
      else if (tex[j] === '}') {
        depth--;
        if (depth === 0) return { body: tex.slice(i + 1, j), end: j + 1 };
      }
    }
    return { body: tex.slice(i + 1), end: tex.length };
  }
  if (tex[i] === '\\') {
    const name = /^\\([A-Za-z]+|.)/.exec(tex.slice(i));
    if (name) return { body: name[0], end: i + name[0].length };
  }
  return { body: tex[i] ?? '', end: Math.min(tex.length, i + 1) };
}

/** Is the whole thing one symbol, so a/b needs no parentheses? */
const simple = (text: string): boolean => /^[\p{L}\p{N}.,′]+$/u.test(text) || [...text].length === 1;
const group = (text: string): string => (simple(text) ? text : `(${text})`);

function script(text: string, table: Record<string, string>, mark: '^' | '_'): string {
  const chars = [...text];
  if (chars.length > 0 && chars.every((char) => table[char] !== undefined)) return chars.map((char) => table[char]).join('');
  if (mark === '^' && (text === '∘' || text === '\\circ')) return '°';
  return chars.length === 1 ? `${mark}${text}` : `${mark}(${text})`;
}

export function latexToUnicode(tex: string): string {
  let out = '';
  let i = 0;
  while (i < tex.length) {
    const char = tex[i]!;
    if (char === '\\') {
      const match = /^\\([A-Za-z]+|.)/.exec(tex.slice(i));
      if (!match) {
        i++;
        continue;
      }
      const name = match[1]!;
      i += match[0].length;
      if (name === '\\') {
        out += ' ';
      } else if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac') {
        const top = readArgument(tex, i);
        const bottom = readArgument(tex, top.end);
        i = bottom.end;
        out += `${group(latexToUnicode(top.body))}/${group(latexToUnicode(bottom.body))}`;
      } else if (name === 'sqrt') {
        let degree = '';
        if (tex[i] === '[') {
          const close = tex.indexOf(']', i);
          degree = close > i ? latexToUnicode(tex.slice(i + 1, close)) : '';
          i = close > i ? close + 1 : i;
        }
        const body = readArgument(tex, i);
        i = body.end;
        const inner = latexToUnicode(body.body);
        out += `${degree ? script(degree, SUPERSCRIPT, '^') : ''}√${simple(inner) ? inner : `(${inner})`}`;
      } else if (ACCENTS[name] !== undefined) {
        const body = readArgument(tex, i);
        i = body.end;
        const inner = latexToUnicode(body.body);
        out += [...inner].length === 1 ? inner + ACCENTS[name] : `${inner}${name === 'vec' ? '⃗' : ''}`;
      } else if (WRAPPERS.has(name)) {
        const body = readArgument(tex, i);
        i = body.end;
        out += name.startsWith('text') || name === 'mbox' || name === 'operatorname' ? body.body : latexToUnicode(body.body);
      } else if (name === 'begin' || name === 'end') {
        i = readArgument(tex, i).end;
        out += ' ';
      } else if (SPACES[name] !== undefined) {
        out += SPACES[name];
      } else if (IGNORED.has(name)) {
        continue;
      } else if (OPERATORS.has(name)) {
        out += name;
      } else if (SYMBOLS[name] !== undefined) {
        out += SYMBOLS[name];
        // A space after a letter-like symbol only ends the command, unless what follows is not a name.
        if (LETTERLIKE.has(name)) {
          let next = i;
          while (tex[next] === ' ') next++;
          if (/[A-Za-z0-9\\]/.test(tex[next] ?? '') && !/^\\(?:approx|le|ge|leq|geq|ne|neq|to|cdot|times|in|equiv|sim)\b/.test(tex.slice(next))) i = next;
        }
      } else {
        out += name;
      }
      continue;
    }
    if (char === '^' || char === '_') {
      const body = readArgument(tex, i + 1);
      i = body.end;
      const inner = body.body === '\\circ' ? '∘' : latexToUnicode(body.body);
      out += script(inner, char === '^' ? SUPERSCRIPT : SUBSCRIPT, char);
      continue;
    }
    if (char === '{' || char === '}') {
      i++;
      continue;
    }
    if (char === '&') {
      out += ' ';
      i++;
      continue;
    }
    if (char === '~') {
      out += ' ';
      i++;
      continue;
    }
    out += char === '-' ? '−' : char;
    i++;
  }
  return out.replace(/ {2,}/g, (spaces) => (spaces.length >= 4 ? '    ' : ' ')).trim();
}

/** Text with $…$ and $$…$$ (and \( … \), \[ … \]) turned into Unicode, the rest left alone. */
export function replaceMath(text: string): string {
  return text
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex: string) => latexToUnicode(tex))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex: string) => latexToUnicode(tex))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, tex: string) => latexToUnicode(tex))
    .replace(/(^|[^\\$])\$([^$\n]+?)\$/g, (_, before: string, tex: string) => before + latexToUnicode(tex));
}
