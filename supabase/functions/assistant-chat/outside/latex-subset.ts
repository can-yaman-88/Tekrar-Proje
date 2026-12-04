// Academic LaTeX subset → Markdown + MathJax converter for render_document (1.4, KARARLAR #4).
//
// Zero external dependencies (pure TypeScript, runs inside Supabase Edge Functions).
// Supports standard academic document structures:
//   - Preamble (\documentclass, \usepackage allowlist, \title, \author, \date, \maketitle)
//   - Sectioning (\part, \chapter, \section, \subsection, \subsubsection, starred variants, \paragraph)
//   - Inline formatting (\textbf, \textit, \emph, \texttt, \underline, \href, \url, Turkish accents, escapes)
//   - Lists (itemize, enumerate, description — nested)
//   - Math ($...$, $$...$$, \(...\), \[...\], equation(*), align(*), gather(*), multline(*), flalign(*), displaymath)
//   - Tables (tabular / tabularx / tabular* with \hline / booktabs rules)
//   - Blocks (quote, quotation, center, theorem/lemma/definition/proposition/corollary/proof/example/remark, verbatim, lstlisting)
//   - Page breaks (\newpage, \clearpage, \pagebreak) and rules (\hrule)
//
// Rejects unsupported packages/commands/environments and syntax errors (unbalanced
// braces, unclosed/mismatched environments, unclosed math) with a line-numbered
// Turkish LatexSubsetError so render_document can return RENDER_FAILED cleanly.

export class LatexSubsetError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(`Satır ${line}: ${message}`);
    this.name = 'LatexSubsetError';
  }
}

export interface ConvertedLatex {
  markdown: string;
  title: string | null;
  author: string | null;
  date: string | null;
}

const UNSUPPORTED_PACKAGES = new Set([
  'tikz',
  'pgfplots',
  'circuitikz',
  'chemfig',
  'minted',
  'tcolorbox',
  'pstricks',
  'pst-plot',
  'asymptote',
  'forest',
  'xy',
  'xypic',
  'tikz-cd',
  'smartdiagram',
]);

const UNSUPPORTED_ENVS = new Set([
  'tikzpicture',
  'pgfpicture',
  'circuitikz',
  'pspicture',
  'axis',
  'semilogyaxis',
  'semilogxaxis',
  'loglogaxis',
  'forest',
  'minted',
  'tcolorbox',
  'algorithm',
  'algorithmic',
  'tikzpicture*',
]);

const UNSUPPORTED_COMMANDS = new Map<string, string>([
  ['includegraphics', 'Görsel gömme (`\\includegraphics`) desteklenmiyor; görselleri upload_file ile yükle.'],
  ['input', 'Harici dosya çağırma (`\\input`) güvenlik nedeniyle desteklenmiyor.'],
  ['include', 'Harici dosya çağırma (`\\include`) güvenlik nedeniyle desteklenmiyor.'],
  ['write18', 'Kabuk komutu (`\\write18`) yasaktır.'],
  ['immediate', 'Düşük seviye TeX dosya işlemi (`\\immediate`) desteklenmiyor.'],
  ['openin', 'Düşük seviye TeX dosya işlemi (`\\openin`) desteklenmiyor.'],
  ['openout', 'Düşük seviye TeX dosya işlemi (`\\openout`) desteklenmiyor.'],
]);

const MATH_ENVS = new Set([
  'equation',
  'equation*',
  'align',
  'align*',
  'gather',
  'gather*',
  'multline',
  'multline*',
  'flalign',
  'flalign*',
  'displaymath',
  'math',
  'eqnarray',
  'eqnarray*',
]);

const ALIGNED_WRAP_ENVS = new Set(['align', 'align*', 'flalign', 'flalign*', 'eqnarray', 'eqnarray*']);
const GATHERED_WRAP_ENVS = new Set(['gather', 'gather*', 'multline', 'multline*']);

const VERBATIM_ENVS = new Set(['verbatim', 'lstlisting', 'Verbatim']);

const LIST_ENVS = new Set(['itemize', 'enumerate', 'description']);

const CALLOUT_ENV_LABELS: Record<string, string> = {
  theorem: 'Teorem',
  lemma: 'Lemma',
  definition: 'Tanım',
  proposition: 'Önerme',
  corollary: 'Sonuç',
  proof: 'İspat',
  example: 'Örnek',
  remark: 'Not',
  note: 'Not',
  solution: 'Çözüm',
};

const PASSTHROUGH_ENVS = new Set(['document', 'center', 'flushleft', 'flushright', 'table', 'table*', 'figure', 'figure*', 'minipage', 'abstract', 'quote', 'quotation']);

/** Computes 1-based line number of character index `pos` in `src`. */
function lineAt(src: string, pos: number): number {
  let line = 1;
  for (let i = 0; i < pos && i < src.length; i++) {
    if (src.charCodeAt(i) === 10) line++;
  }
  return line;
}

/** Strips unescaped `%` comments while preserving exact line count (keeps `\n`). */
function stripCommentsPreservingLines(src: string): string {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  let inVerbatim = false;
  let verbatimEnv = '';
  return lines
    .map((line) => {
      if (inVerbatim) {
        if (line.includes(`\\end{${verbatimEnv}}`)) {
          inVerbatim = false;
          verbatimEnv = '';
        }
        return line;
      }
      const verbStart = /\\begin\{(verbatim|lstlisting|Verbatim)\}/.exec(line);
      if (verbStart) {
        inVerbatim = true;
        verbatimEnv = verbStart[1]!;
        return line;
      }
      let escaped = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i]!;
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          escaped = true;
          continue;
        }
        if (ch === '%') {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
}

/** Reads a balanced `{...}` group starting at `start` (which must be `{`). */
function readBraceGroup(src: string, start: number, lineOffset = 0): { content: string; end: number } {
  if (src[start] !== '{') {
    throw new LatexSubsetError('Beklenen `{` bulunamadı.', lineOffset + lineAt(src, start));
  }
  let depth = 0;
  let i = start;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return { content: src.slice(start + 1, i), end: i + 1 };
    }
    i++;
  }
  throw new LatexSubsetError('Kapatılmamış `{` küme parantezi.', lineOffset + lineAt(src, start));
}

/** Reads an optional `[...]` argument starting at `start` (after skipping spaces), or null. */
function readOptionalBracket(src: string, start: number): { content: string; end: number } | null {
  let i = start;
  while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  if (src[i] !== '[') return null;
  let depth = 0;
  const openPos = i;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return { content: src.slice(openPos + 1, i), end: i + 1 };
    }
    i++;
  }
  return null;
}

/** Validates brace balance, environment matching, math delimiters, and disallowed packages/commands. */
function validateLatexStructure(src: string): void {
  const envStack: { name: string; line: number }[] = [];
  const braceStack: number[] = [];
  let inDisplayBracketLine: number | null = null;
  let inDisplayDollarLine: number | null = null;
  let inInlineParenLine: number | null = null;
  let inInlineDollarLine: number | null = null;
  let inVerbatimEnv: string | null = null;

  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;

    if (inVerbatimEnv !== null) {
      const endTag = `\\end{${inVerbatimEnv}}`;
      if (src.startsWith(endTag, i)) {
        const top = envStack.pop();
        if (!top || top.name !== inVerbatimEnv) {
          throw new LatexSubsetError(`Eşleşmeyen \`\\end{${inVerbatimEnv}}\`.`, lineAt(src, i));
        }
        inVerbatimEnv = null;
        i += endTag.length;
        continue;
      }
      i++;
      continue;
    }

    if (ch === '\\') {
      const next = src[i + 1];
      if (next === undefined) {
        i++;
        continue;
      }
      if (next === '[') {
        if (inDisplayBracketLine !== null) {
          throw new LatexSubsetError('İç içe `\\[` matematik bloğu açılmış.', lineAt(src, i));
        }
        inDisplayBracketLine = lineAt(src, i);
        i += 2;
        continue;
      }
      if (next === ']') {
        if (inDisplayBracketLine === null) {
          throw new LatexSubsetError('Eşleşmeyen `\\]` matematik kapatması.', lineAt(src, i));
        }
        inDisplayBracketLine = null;
        i += 2;
        continue;
      }
      if (next === '(') {
        if (inInlineParenLine !== null) {
          throw new LatexSubsetError('İç içe `\\(` satır içi matematik açılmış.', lineAt(src, i));
        }
        inInlineParenLine = lineAt(src, i);
        i += 2;
        continue;
      }
      if (next === ')') {
        if (inInlineParenLine === null) {
          throw new LatexSubsetError('Eşleşmeyen `\\)` satır içi matematik kapatması.', lineAt(src, i));
        }
        inInlineParenLine = null;
        i += 2;
        continue;
      }
      // Escaped single symbol (\{, \}, \$, \%, \\, \,, etc.)
      if (!/[a-zA-Z]/.test(next)) {
        i += 2;
        continue;
      }
      // Command name
      let j = i + 1;
      while (j < src.length && /[a-zA-Z]/.test(src[j]!)) j++;
      if (src[j] === '*') j++;
      const cmd = src.slice(i + 1, j);
      const cmdLine = lineAt(src, i);

      const forbidden = UNSUPPORTED_COMMANDS.get(cmd);
      if (forbidden) throw new LatexSubsetError(forbidden, cmdLine);

      if (cmd === 'usepackage') {
        let k = j;
        const opt = readOptionalBracket(src, k);
        if (opt) k = opt.end;
        while (k < src.length && (src[k] === ' ' || src[k] === '\t')) k++;
        if (src[k] === '{') {
          const grp = readBraceGroup(src, k);
          const pkgs = grp.content.split(',').map((p) => p.trim().toLowerCase()).filter(Boolean);
          for (const pkg of pkgs) {
            if (UNSUPPORTED_PACKAGES.has(pkg)) {
              throw new LatexSubsetError(
                `Desteklenmeyen paket: \`${pkg}\` (yalnızca temel akademik LaTeX altkümesi desteklenir).`,
                cmdLine,
              );
            }
          }
          i = grp.end;
          continue;
        }
      }

      if (cmd === 'begin' || cmd === 'end') {
        let k = j;
        while (k < src.length && (src[k] === ' ' || src[k] === '\t')) k++;
        if (src[k] !== '{') {
          throw new LatexSubsetError(`\`\\${cmd}\` komutundan sonra ortam adı \`{...}\` beklenir.`, cmdLine);
        }
        const grp = readBraceGroup(src, k);
        const envName = grp.content.trim();
        if (!envName) {
          throw new LatexSubsetError(`\`\\${cmd}{}\` ortam adı boş olamaz.`, cmdLine);
        }
        if (cmd === 'begin') {
          if (UNSUPPORTED_ENVS.has(envName)) {
            throw new LatexSubsetError(`Desteklenmeyen LaTeX ortamı: \`${envName}\`.`, cmdLine);
          }
          envStack.push({ name: envName, line: cmdLine });
          if (VERBATIM_ENVS.has(envName)) inVerbatimEnv = envName;
        } else {
          const top = envStack.pop();
          if (!top) {
            throw new LatexSubsetError(`Eşleşmeyen \`\\end{${envName}}\`.`, cmdLine);
          }
          if (top.name !== envName) {
            throw new LatexSubsetError(
              `\`\\begin{${top.name}}\` (satır ${top.line}) yerine \`\\end{${envName}}\` ile kapatılmış.`,
              cmdLine,
            );
          }
        }
        i = grp.end;
        continue;
      }

      i = j;
      continue;
    }

    if (ch === '{') {
      braceStack.push(lineAt(src, i));
      i++;
      continue;
    }
    if (ch === '}') {
      if (braceStack.length === 0) {
        throw new LatexSubsetError('Eşleşmeyen `}` küme parantezi.', lineAt(src, i));
      }
      braceStack.pop();
      i++;
      continue;
    }

    // Math `$` / `$$` tracking (only outside math environments like equation/align)
    const inMathEnv = envStack.some((e) => MATH_ENVS.has(e.name));
    if (ch === '$' && !inMathEnv && inDisplayBracketLine === null && inInlineParenLine === null) {
      if (src[i + 1] === '$') {
        if (inInlineDollarLine !== null) {
          throw new LatexSubsetError('Kapatılmamış `$` içinde `$$` kullanılmış.', lineAt(src, i));
        }
        inDisplayDollarLine = inDisplayDollarLine === null ? lineAt(src, i) : null;
        i += 2;
        continue;
      }
      if (inDisplayDollarLine === null) {
        inInlineDollarLine = inInlineDollarLine === null ? lineAt(src, i) : null;
      }
      i++;
      continue;
    }

    // Paragraph break inside unclosed inline math
    if (ch === '\n' && src[i + 1] === '\n') {
      if (inInlineDollarLine !== null) {
        throw new LatexSubsetError('Kapatılmamış satır içi `$` matematik ifadesi.', inInlineDollarLine);
      }
      if (inInlineParenLine !== null) {
        throw new LatexSubsetError('Kapatılmamış satır içi `\\(` matematik ifadesi.', inInlineParenLine);
      }
    }

    i++;
  }

  if (inDisplayBracketLine !== null) {
    throw new LatexSubsetError('Kapatılmamış `\\[` matematik bloğu.', inDisplayBracketLine);
  }
  if (inDisplayDollarLine !== null) {
    throw new LatexSubsetError('Kapatılmamış `$$` matematik bloğu.', inDisplayDollarLine);
  }
  if (inInlineParenLine !== null) {
    throw new LatexSubsetError('Kapatılmamış `\\(` satır içi matematik ifadesi.', inInlineParenLine);
  }
  if (inInlineDollarLine !== null) {
    throw new LatexSubsetError('Kapatılmamış `$` satır içi matematik ifadesi.', inInlineDollarLine);
  }
  if (braceStack.length > 0) {
    throw new LatexSubsetError('Kapatılmamış `{` küme parantezi.', braceStack[braceStack.length - 1]!);
  }
  if (envStack.length > 0) {
    const top = envStack[envStack.length - 1]!;
    throw new LatexSubsetError(`\`\\begin{${top.name}}\` ortamı kapatılmamış.`, top.line);
  }
}

/** Finds matching `\end{envName}` accounting for nested `\begin{envName}...\end{envName}`. */
function findMatchingEnd(src: string, startAfterBegin: number, envName: string, openLine: number): { body: string; end: number } {
  const beginTag = `\\begin{${envName}}`;
  const endTag = `\\end{${envName}}`;
  let depth = 1;
  let i = startAfterBegin;
  while (i < src.length) {
    if (src.startsWith(beginTag, i)) {
      depth++;
      i += beginTag.length;
      continue;
    }
    if (src.startsWith(endTag, i)) {
      depth--;
      if (depth === 0) {
        return { body: src.slice(startAfterBegin, i), end: i + endTag.length };
      }
      i += endTag.length;
      continue;
    }
    i++;
  }
  throw new LatexSubsetError(`\`\\begin{${envName}}\` ortamı kapatılmamış.`, openLine);
}

/** Extracts preamble metadata (\title, \author, \date) and body inside \begin{document}...\end{document}. */
function extractDocumentParts(src: string): { body: string; title: string | null; author: string | null; date: string | null } {
  let title: string | null = null;
  let author: string | null = null;
  let date: string | null = null;

  const extractMeta = (text: string, cmd: string): string | null => {
    const idx = text.indexOf(`\\${cmd}{`);
    if (idx === -1) return null;
    try {
      const grp = readBraceGroup(text, idx + cmd.length + 1);
      return convertInlineLatex(grp.content).trim() || null;
    } catch {
      return null;
    }
  };

  title = extractMeta(src, 'title');
  author = extractMeta(src, 'author');
  date = extractMeta(src, 'date');

  const docStartMatch = /\\begin\{document\}/.exec(src);
  if (!docStartMatch) {
    // Fragment without \begin{document}: strip preamble directives if any.
    const cleaned = src
      .replace(/\\documentclass(?:\[[^\]]*\])?\{[^}]*\}/g, '')
      .replace(/\\usepackage(?:\[[^\]]*\])?\{[^}]*\}/g, '')
      .replace(/\\(?:title|author|date)\{[^}]*\}/g, '');
    return { body: cleaned, title, author, date };
  }
  const afterStart = docStartMatch.index + docStartMatch[0].length;
  const matched = findMatchingEnd(src, afterStart, 'document', lineAt(src, docStartMatch.index));
  return { body: matched.body, title, author, date };
}

const ACCENT_MAP: Record<string, Record<string, string>> = {
  '"': { u: 'ü', U: 'Ü', o: 'ö', O: 'Ö', a: 'ä', A: 'Ä', e: 'ë', E: 'Ë', i: 'ï' },
  'c': { c: 'ç', C: 'Ç', s: 'ş', S: 'Ş' },
  'u': { g: 'ğ', G: 'Ğ' },
  '.': { I: 'İ', i: 'i' },
  "'": { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', c: 'ć' },
  '^': { a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û', A: 'Â', I: 'Î', U: 'Û' },
};

/** Converts inline LaTeX prose (preserving `$...$` and `\(...\)` math untouched) into Markdown. */
function convertInlineLatex(input: string): string {
  let out = '';
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    // Inline math $...$ — keep raw TeX for MathJax
    if (ch === '$' && input[i + 1] !== '$') {
      let j = i + 1;
      while (j < input.length) {
        if (input[j] === '\\' && j + 1 < input.length) {
          j += 2;
          continue;
        }
        if (input[j] === '$') break;
        j++;
      }
      if (j < input.length) {
        out += input.slice(i, j + 1);
        i = j + 1;
        continue;
      }
    }

    // Inline math \( ... \) → $...$
    if (ch === '\\' && input[i + 1] === '(') {
      const close = input.indexOf('\\)', i + 2);
      if (close !== -1) {
        out += `$${input.slice(i + 2, close).trim()}$`;
        i = close + 2;
        continue;
      }
    }

    // Typography dashes & quotes
    if (ch === '-' && input[i + 1] === '-' && input[i + 2] === '-') {
      out += '—';
      i += 3;
      continue;
    }
    if (ch === '-' && input[i + 1] === '-') {
      out += '–';
      i += 2;
      continue;
    }
    if (ch === '`' && input[i + 1] === '`') {
      out += '“';
      i += 2;
      continue;
    }
    if (ch === "'" && input[i + 1] === "'") {
      out += '”';
      i += 2;
      continue;
    }
    if (ch === '~') {
      out += ' ';
      i++;
      continue;
    }

    // Bare grouping braces `{text}` in prose
    if (ch === '{') {
      const grp = readBraceGroup(input, i);
      out += convertInlineLatex(grp.content);
      i = grp.end;
      continue;
    }

    if (ch === '\\') {
      const next = input[i + 1];
      if (next === undefined) {
        i++;
        continue;
      }
      // Line break \\ or \\[4pt]
      if (next === '\\') {
        let end = i + 2;
        const opt = readOptionalBracket(input, end);
        if (opt) end = opt.end;
        out += '\n';
        i = end;
        continue;
      }
      // Accent commands like \"u, \'e, \^a, \.{I}
      if (next in ACCENT_MAP) {
        const table = ACCENT_MAP[next]!;
        if (input[i + 2] === '{') {
          const grp = readBraceGroup(input, i + 2);
          out += table[grp.content] ?? grp.content;
          i = grp.end;
          continue;
        }
        const target = input[i + 2] ?? '';
        if (target && table[target]) {
          out += table[target];
          i += 3;
          continue;
        }
      }
      // Escaped literal characters
      if ('%&_#{}'.includes(next)) {
        out += next;
        i += 2;
        continue;
      }
      if (next === '$') {
        out += '\\$';
        i += 2;
        continue;
      }
      if (next === ',' || next === ';' || next === ':' || next === ' ') {
        out += ' ';
        i += 2;
        continue;
      }
      if (!/[a-zA-Z]/.test(next)) {
        i += 2;
        continue;
      }

      let j = i + 1;
      while (j < input.length && /[a-zA-Z]/.test(input[j]!)) j++;
      if (input[j] === '*') j++;
      const cmd = input.slice(i + 1, j);

      // Single-letter Turkish/diacritic commands \c{c}, \u{g}, \i
      if ((cmd === 'c' || cmd === 'u') && input[j] === '{') {
        const grp = readBraceGroup(input, j);
        out += ACCENT_MAP[cmd]?.[grp.content] ?? grp.content;
        i = grp.end;
        continue;
      }
      if (cmd === 'i') {
        out += 'ı';
        i = j;
        continue;
      }
      if (cmd === 'textbackslash') {
        out += '\\';
        i = j;
        continue;
      }
      if (cmd === 'dots' || cmd === 'ldots') {
        out += '…';
        i = j;
        continue;
      }
      if (cmd === 'newline') {
        out += '\n';
        i = j;
        continue;
      }
      if (cmd === 'textbf' || cmd === 'mathbf') {
        if (input[j] === '{') {
          const grp = readBraceGroup(input, j);
          out += `**${convertInlineLatex(grp.content).trim()}**`;
          i = grp.end;
          continue;
        }
      }
      if (cmd === 'textit' || cmd === 'emph' || cmd === 'textsl' || cmd === 'underline') {
        if (input[j] === '{') {
          const grp = readBraceGroup(input, j);
          out += `*${convertInlineLatex(grp.content).trim()}*`;
          i = grp.end;
          continue;
        }
      }
      if (cmd === 'texttt' || cmd === 'verb') {
        if (cmd === 'texttt' && input[j] === '{') {
          const grp = readBraceGroup(input, j);
          out += `\`${grp.content}\``;
          i = grp.end;
          continue;
        }
      }
      if (cmd === 'href') {
        if (input[j] === '{') {
          const urlGrp = readBraceGroup(input, j);
          if (input[urlGrp.end] === '{') {
            const labelGrp = readBraceGroup(input, urlGrp.end);
            out += `[${convertInlineLatex(labelGrp.content).trim()}](${urlGrp.content.trim()})`;
            i = labelGrp.end;
            continue;
          }
        }
      }
      if (cmd === 'url') {
        if (input[j] === '{') {
          const urlGrp = readBraceGroup(input, j);
          out += urlGrp.content.trim();
          i = urlGrp.end;
          continue;
        }
      }
      if (cmd === 'textcolor' || cmd === 'colorbox') {
        if (input[j] === '{') {
          const first = readBraceGroup(input, j);
          if (input[first.end] === '{') {
            const second = readBraceGroup(input, first.end);
            out += convertInlineLatex(second.content);
            i = second.end;
            continue;
          }
        }
      }
      if (cmd === 'text' || cmd === 'textrm' || cmd === 'textsf' || cmd === 'textsc' || cmd === 'mbox' || cmd === 'hbox') {
        if (input[j] === '{') {
          const grp = readBraceGroup(input, j);
          out += convertInlineLatex(grp.content);
          i = grp.end;
          continue;
        }
      }
      if (cmd === 'footnote') {
        if (input[j] === '{') {
          const grp = readBraceGroup(input, j);
          out += ` (${convertInlineLatex(grp.content).trim()})`;
          i = grp.end;
          continue;
        }
      }
      if (cmd === 'SI' || cmd === 'qty') {
        if (input[j] === '{') {
          const val = readBraceGroup(input, j);
          if (input[val.end] === '{') {
            const unit = readBraceGroup(input, val.end);
            out += `${val.content.trim()} ${unit.content.replace(/\\/g, '').trim()}`;
            i = unit.end;
            continue;
          }
        }
      }
      // Harmless formatting / spacing / cross-ref commands to strip cleanly
      if (
        /^(?:noindent|centering|raggedright|raggedleft|smallskip|medskip|bigskip|hfill|vfill|quad|qquad|qed|small|footnotesize|scriptsize|tiny|normalsize|large|Large|LARGE|huge|Huge|bfseries|itshape|rmfamily|ttfamily|sffamily|maketitle|tableofcontents|clearpage|cleardoublepage)$/.test(
          cmd,
        )
      ) {
        i = j;
        continue;
      }
      if (/^(?:vspace\*?|hspace\*?|label|ref|eqref|pageref|cite|phantom|setlength|addtolength|setcounter|pagestyle|thispagestyle|caption)$/.test(cmd)) {
        let end = j;
        const opt = readOptionalBracket(input, end);
        if (opt) end = opt.end;
        if (input[end] === '{') {
          const first = readBraceGroup(input, end);
          end = first.end;
          if (cmd === 'setlength' || cmd === 'addtolength' || cmd === 'setcounter') {
            if (input[end] === '{') end = readBraceGroup(input, end).end;
          }
          if (cmd === 'caption') {
            out += `*${convertInlineLatex(first.content).trim()}*`;
          } else if (cmd === 'ref' || cmd === 'eqref') {
            out += cmd === 'eqref' ? `(${first.content.trim()})` : first.content.trim();
          }
        }
        i = end;
        continue;
      }

      // Unknown inline command with brace argument: unwrap text safely
      if (input[j] === '{') {
        const grp = readBraceGroup(input, j);
        out += convertInlineLatex(grp.content);
        i = grp.end;
        continue;
      }

      i = j;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

/** Splits a `tabular` body on top-level `\\` rows and unescaped `&` cells into a Markdown table. */
function convertTabular(body: string): string {
  // Strip leading column spec `{lcr}` or `{|c|c|}` and optional width spec for tabularx/tabular*
  let rest = body.trim();
  if (rest.startsWith('{')) {
    const first = readBraceGroup(rest, 0);
    rest = rest.slice(first.end).trim();
    // tabularx / tabular* has two brace groups: {width}{colspec}
    if (rest.startsWith('{') && /^[|lcrpXmS@{}\s.*<>!]+$/.test(readBraceGroup(rest, 0).content)) {
      const second = readBraceGroup(rest, 0);
      rest = rest.slice(second.end).trim();
    }
  }
  const cleaned = rest
    .replace(/\\(?:hline|toprule|midrule|bottomrule)\b/g, '')
    .replace(/\\cline\{[^}]*\}/g, '')
    .replace(/\\multicolumn\{[^}]*\}\{[^}]*\}\{([^}]*)\}/g, '$1');

  // Split rows on `\\` (outside braces)
  const rawRows: string[] = [];
  let current = '';
  let depth = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    if (depth === 0 && ch === '\\' && cleaned[i + 1] === '\\') {
      rawRows.push(current);
      current = '';
      i += 1;
      const opt = readOptionalBracket(cleaned, i + 1);
      if (opt) i = opt.end - 1;
      continue;
    }
    current += ch;
  }
  if (current.trim()) rawRows.push(current);

  const rows: string[][] = [];
  for (const rawRow of rawRows) {
    const trimmed = rawRow.trim();
    if (!trimmed) continue;
    const cells: string[] = [];
    let cell = '';
    let d = 0;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i]!;
      if (ch === '\\' && trimmed[i + 1] === '&') {
        cell += '&';
        i++;
        continue;
      }
      if (ch === '{') d++;
      else if (ch === '}') d = Math.max(0, d - 1);
      if (d === 0 && ch === '&') {
        cells.push(convertInlineLatex(cell).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim());
        cell = '';
        continue;
      }
      cell += ch;
    }
    cells.push(convertInlineLatex(cell).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim());
    if (cells.some((c) => c.length > 0)) rows.push(cells);
  }

  if (rows.length === 0) return '';
  const cols = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: cols }, (_, idx) => r[idx] ?? '');
  const header = pad(rows[0]!);
  const sep = Array.from({ length: cols }, () => '---');
  const dataRows = rows.slice(1).map(pad);
  return [
    `| ${header.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...dataRows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');
}

/** Converts a list environment (`itemize`, `enumerate`, `description`) with arbitrary nesting. */
function convertList(kind: string, body: string, depth: number): string {
  // Split at top-level `\item` commands (not inside nested \begin...\end)
  const items: { label: string | null; content: string }[] = [];
  let i = 0;
  let nest = 0;
  let currentLabel: string | null = null;
  let currentStart = -1;

  while (i < body.length) {
    if (body.startsWith('\\begin{', i)) {
      const grp = readBraceGroup(body, i + 6);
      nest++;
      i = grp.end;
      continue;
    }
    if (body.startsWith('\\end{', i)) {
      const grp = readBraceGroup(body, i + 4);
      nest = Math.max(0, nest - 1);
      i = grp.end;
      continue;
    }
    if (nest === 0 && body.startsWith('\\item', i) && !/[a-zA-Z]/.test(body[i + 5] ?? '')) {
      if (currentStart !== -1) {
        items.push({ label: currentLabel, content: body.slice(currentStart, i).trim() });
      }
      let nextPos = i + 5;
      const opt = readOptionalBracket(body, nextPos);
      currentLabel = opt ? convertInlineLatex(opt.content).trim() : null;
      if (opt) nextPos = opt.end;
      currentStart = nextPos;
      i = nextPos;
      continue;
    }
    i++;
  }
  if (currentStart !== -1) {
    items.push({ label: currentLabel, content: body.slice(currentStart).trim() });
  }

  const indent = '  '.repeat(depth);
  const outLines: string[] = [];
  let num = 1;
  for (const item of items) {
    const marker = kind === 'enumerate' ? `${num++}.` : '-';
    const converted = convertBlocks(item.content, depth + 1).trim();
    const lines = converted.split('\n');
    const first = lines[0] ?? '';
    const prefix = item.label ? `**${item.label}** ` : '';
    outLines.push(`${indent}${marker} ${prefix}${first}`.trimEnd());
    for (const restLine of lines.slice(1)) {
      if (restLine.trim() === '') continue;
      // Nested list lines already carry their own indentation.
      if (/^\s*(?:-|\d+\.)\s/.test(restLine)) outLines.push(restLine);
      else outLines.push(`${indent}  ${restLine.trim()}`);
    }
  }
  return outLines.join('\n');
}

/** Converts block-level LaTeX body into Markdown blocks. */
function convertBlocks(src: string, listDepth = 0): string {
  const out: string[] = [];
  let buf = '';

  const flushProse = () => {
    const trimmed = buf.trim();
    buf = '';
    if (!trimmed) return;
    // Preserve paragraph breaks (blank lines)
    const paras = trimmed.split(/\n{2,}/);
    for (const para of paras) {
      const converted = convertInlineLatex(para).replace(/[ \t]+\n/g, '\n').trim();
      if (converted) out.push(converted);
    }
  };

  let i = 0;
  while (i < src.length) {
    // Display math \[ ... \]
    if (src[i] === '\\' && src[i + 1] === '[') {
      flushProse();
      const close = src.indexOf('\\]', i + 2);
      if (close === -1) throw new LatexSubsetError('Kapatılmamış `\\[` matematik bloğu.', lineAt(src, i));
      const tex = src.slice(i + 2, close).trim();
      if (tex) out.push(`$$\n${tex}\n$$`);
      i = close + 2;
      continue;
    }

    // Display math $$ ... $$
    if (src[i] === '$' && src[i + 1] === '$') {
      flushProse();
      const close = src.indexOf('$$', i + 2);
      if (close === -1) throw new LatexSubsetError('Kapatılmamış `$$` matematik bloğu.', lineAt(src, i));
      const tex = src.slice(i + 2, close).trim();
      if (tex) out.push(`$$\n${tex}\n$$`);
      i = close + 2;
      continue;
    }

    // Block commands & environments
    if (src[i] === '\\' && /[a-zA-Z]/.test(src[i + 1] ?? '')) {
      let j = i + 1;
      while (j < src.length && /[a-zA-Z]/.test(src[j]!)) j++;
      if (src[j] === '*') j++;
      const cmd = src.slice(i + 1, j);

      // Page breaks and rules
      if (cmd === 'newpage' || cmd === 'clearpage' || cmd === 'pagebreak') {
        flushProse();
        out.push('<!-- pagebreak -->');
        i = j;
        continue;
      }
      if (cmd === 'hrule') {
        flushProse();
        out.push('---');
        i = j;
        continue;
      }

      // Sectioning headings
      const headingLevel: Record<string, number> = {
        part: 1,
        'part*': 1,
        chapter: 1,
        'chapter*': 1,
        section: 2,
        'section*': 2,
        subsection: 3,
        'subsection*': 3,
        subsubsection: 4,
        'subsubsection*': 4,
      };
      if (cmd in headingLevel) {
        let k = j;
        const opt = readOptionalBracket(src, k);
        if (opt) k = opt.end;
        while (k < src.length && (src[k] === ' ' || src[k] === '\t')) k++;
        if (src[k] === '{') {
          flushProse();
          const grp = readBraceGroup(src, k);
          const headingText = convertInlineLatex(grp.content).replace(/\s+/g, ' ').trim();
          out.push(`${'#'.repeat(headingLevel[cmd]!)} ${headingText}`);
          i = grp.end;
          continue;
        }
      }
      if (cmd === 'paragraph' || cmd === 'paragraph*') {
        let k = j;
        while (k < src.length && (src[k] === ' ' || src[k] === '\t')) k++;
        if (src[k] === '{') {
          flushProse();
          const grp = readBraceGroup(src, k);
          buf += `**${convertInlineLatex(grp.content).trim()}** `;
          i = grp.end;
          continue;
        }
      }

      // Environments \begin{env}...\end{env}
      if (cmd === 'begin') {
        let k = j;
        while (k < src.length && (src[k] === ' ' || src[k] === '\t')) k++;
        if (src[k] === '{') {
          const nameGrp = readBraceGroup(src, k);
          const envName = nameGrp.content.trim();
          const openLine = lineAt(src, i);
          const matched = findMatchingEnd(src, nameGrp.end, envName, openLine);

          if (VERBATIM_ENVS.has(envName)) {
            flushProse();
            const body = matched.body.replace(/^\n/, '').replace(/\n$/, '');
            out.push(`\`\`\`\n${body}\n\`\`\``);
            i = matched.end;
            continue;
          }
          if (MATH_ENVS.has(envName)) {
            flushProse();
            const inner = matched.body.replace(/\\label\{[^}]*\}/g, '').replace(/\\nonumber\b/g, '').trim();
            let tex = inner;
            if (ALIGNED_WRAP_ENVS.has(envName)) tex = `\\begin{aligned}\n${inner}\n\\end{aligned}`;
            else if (GATHERED_WRAP_ENVS.has(envName)) tex = `\\begin{gathered}\n${inner}\n\\end{gathered}`;
            if (tex) out.push(`$$\n${tex}\n$$`);
            i = matched.end;
            continue;
          }
          if (LIST_ENVS.has(envName)) {
            flushProse();
            let listBody = matched.body;
            const opt = readOptionalBracket(listBody, 0);
            if (opt) listBody = listBody.slice(opt.end);
            const listMd = convertList(envName, listBody, listDepth);
            if (listMd) out.push(listMd);
            i = matched.end;
            continue;
          }
          if (envName === 'tabular' || envName === 'tabular*' || envName === 'tabularx') {
            flushProse();
            const tableMd = convertTabular(matched.body);
            if (tableMd) out.push(tableMd);
            i = matched.end;
            continue;
          }
          if (envName === 'quote' || envName === 'quotation') {
            flushProse();
            const innerMd = convertBlocks(matched.body, listDepth).trim();
            if (innerMd) {
              out.push(innerMd.split('\n').map((l) => (l.trim() ? `> ${l}` : '>')).join('\n'));
            }
            i = matched.end;
            continue;
          }
          if (envName in CALLOUT_ENV_LABELS) {
            flushProse();
            let envBody = matched.body;
            const opt = readOptionalBracket(envBody, 0);
            const extraTitle = opt ? ` (${convertInlineLatex(opt.content).trim()})` : '';
            if (opt) envBody = envBody.slice(opt.end);
            const innerMd = convertBlocks(envBody, listDepth).trim();
            const header = `**${CALLOUT_ENV_LABELS[envName]}${extraTitle}.**`;
            const combined = innerMd ? `${header} ${innerMd}` : header;
            out.push(combined.split('\n').map((l) => (l.trim() ? `> ${l}` : '>')).join('\n'));
            i = matched.end;
            continue;
          }
          if (PASSTHROUGH_ENVS.has(envName)) {
            flushProse();
            let innerBody = matched.body;
            const opt = readOptionalBracket(innerBody, 0);
            if (opt) innerBody = innerBody.slice(opt.end);
            const innerMd = convertBlocks(innerBody, listDepth).trim();
            if (innerMd) out.push(innerMd);
            i = matched.end;
            continue;
          }
          // Unknown non-blacklisted environment: fail clearly with line number so broken input never silently drops content.
          throw new LatexSubsetError(`Desteklenmeyen LaTeX ortamı: \`${envName}\`.`, openLine);
        }
      }
    }

    buf += src[i]!;
    i++;
  }

  flushProse();
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Converts an academic LaTeX document or fragment to Markdown + MathJax blocks.
 * Throws `LatexSubsetError` (with 1-based line number) on invalid or unsupported LaTeX.
 */
export function latexSubsetToMarkdown(latex: string): ConvertedLatex {
  if (!latex || !latex.trim()) {
    throw new LatexSubsetError('LaTeX içeriği boş olamaz.', 1);
  }
  const stripped = stripCommentsPreservingLines(latex);
  validateLatexStructure(stripped);
  const { body, title, author, date } = extractDocumentParts(stripped);
  const markdown = convertBlocks(body);
  if (!markdown.trim()) {
    throw new LatexSubsetError('Derlenecek belge içeriği bulunamadı.', 1);
  }
  return { markdown, title, author, date };
}

/**
 * Lightweight pre-render syntax check for Markdown input (unclosed display math
 * or code fences), throwing `LatexSubsetError` with exact 1-based line numbers.
 */
export function validateMarkdownForRender(markdown: string): void {
  if (!markdown || !markdown.trim()) {
    throw new LatexSubsetError('Belge içeriği boş olamaz.', 1);
  }
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let fenceLine: number | null = null;
  let fenceMarker = '';
  let displayDollarLine: number | null = null;
  let displayBracketLine: number | null = null;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const trimmed = lines[idx]!.trim();

    if (fenceLine !== null) {
      if (trimmed.startsWith(fenceMarker)) {
        fenceLine = null;
        fenceMarker = '';
      }
      continue;
    }

    const fence = /^(```|~~~)/.exec(trimmed);
    if (fence) {
      fenceLine = lineNum;
      fenceMarker = fence[1]!;
      continue;
    }

    if (displayDollarLine !== null) {
      if (trimmed.includes('$$')) displayDollarLine = null;
      continue;
    }
    if (displayBracketLine !== null) {
      if (trimmed.includes('\\]')) displayBracketLine = null;
      continue;
    }

    if (trimmed.startsWith('$$')) {
      const rest = trimmed.slice(2);
      if (!rest.includes('$$')) displayDollarLine = lineNum;
      continue;
    }
    if (trimmed.startsWith('\\[')) {
      const rest = trimmed.slice(2);
      if (!rest.includes('\\]')) displayBracketLine = lineNum;
      continue;
    }
  }

  if (fenceLine !== null) {
    throw new LatexSubsetError('Kapatılmamış kod bloğu (```).', fenceLine);
  }
  if (displayDollarLine !== null) {
    throw new LatexSubsetError('Kapatılmamış `$$` matematik bloğu.', displayDollarLine);
  }
  if (displayBracketLine !== null) {
    throw new LatexSubsetError('Kapatılmamış `\\[` matematik bloğu.', displayBracketLine);
  }
}
