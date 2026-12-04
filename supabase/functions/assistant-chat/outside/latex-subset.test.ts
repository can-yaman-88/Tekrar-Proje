import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';
import {
  LatexSubsetError,
  latexSubsetToMarkdown,
  validateMarkdownForRender,
} from './latex-subset.ts';

Deno.test('latexSubsetToMarkdown converts full academic LaTeX document with Turkish, lists, tables and math', () => {
  const tex = String.raw`
\documentclass[11pt]{article}
\usepackage[utf8]{inputenc}
\usepackage{amsmath, amssymb, booktabs}
\title{Carnot \c{C}evrimi \"Ozeti}
\author{Öğrenci}

\begin{document}
\maketitle

\section*{Termodinamik Verim}
Carnot çevriminin verimi \textbf{mutlak sıcaklık} ile verilir ($T_C < T_H$):
\begin{align*}
  \eta &= 1 - \frac{T_C}{T_H} \\
  \Delta S &= \oint \frac{\delta Q_{\text{rev}}}{T} = 0
\end{align*}

\subsection{Önemli Noktalar}
\begin{itemize}
  \item Sıcaklıklar \emph{Kelvin} cinsinden yazılmalıdır.
  \item İkinci yasa: \( \Delta S_{\text{evren}} \ge 0 \).
  \begin{enumerate}
    \item İzotermal genleşme
    \item Adyabatik genleşme
  \end{enumerate}
\end{itemize}

\begin{tabular}{lcc}
\toprule
Süreç & Isı & İş \\
\midrule
İzotermal & $Q_H$ & $W_1$ \\
Adyabatik & $0$ & $W_2$ \\
\bottomrule
\end{tabular}

\newpage
\begin{theorem}[Carnot]
Hiçbir ısı makinesi tersinir Carnot makinesinden daha verimli olamaz.
\end{theorem}
\end{document}
`;

  const res = latexSubsetToMarkdown(tex);
  assertEquals(res.title, 'Carnot Çevrimi Özeti');
  assert(res.markdown.includes('## Termodinamik Verim'));
  assert(res.markdown.includes('**mutlak sıcaklık**'));
  assert(res.markdown.includes('\\begin{aligned}'));
  assert(res.markdown.includes('\\frac{T_C}{T_H}'));
  assert(res.markdown.includes('### Önemli Noktalar'));
  assert(res.markdown.includes('- Sıcaklıklar *Kelvin*'));
  assert(res.markdown.includes('  1. İzotermal genleşme'));
  assert(res.markdown.includes('| Süreç | Isı | İş |'));
  assert(res.markdown.includes('| İzotermal | $Q_H$ | $W_1$ |'));
  assert(res.markdown.includes('<!-- pagebreak -->'));
  assert(res.markdown.includes('> **Teorem (Carnot).**'));
});

Deno.test('latexSubsetToMarkdown reports exact line numbers on syntax errors and unsupported packages', () => {
  // Unclosed brace on line 3
  const errBrace = assertThrows(
    () => latexSubsetToMarkdown('Satır bir\n\n\\textbf{kapanmadı\nSatır dört'),
    LatexSubsetError,
  );
  assertEquals(errBrace.line, 3);

  // Mismatched environment on line 4
  const errMismatch = assertThrows(
    () => latexSubsetToMarkdown('\\begin{itemize}\n\\item a\n\\item b\n\\end{enumerate}'),
    LatexSubsetError,
  );
  assertEquals(errMismatch.line, 4);

  // Unclosed environment opened on line 2
  const errUnclosedEnv = assertThrows(
    () => latexSubsetToMarkdown('Başlık\n\\begin{align*}\na &= b'),
    LatexSubsetError,
  );
  assertEquals(errUnclosedEnv.line, 2);

  // Unsupported package (tikz) on line 2
  const errPkg = assertThrows(
    () => latexSubsetToMarkdown('\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}\nHi\n\\end{document}'),
    LatexSubsetError,
  );
  assertEquals(errPkg.line, 2);
  assert(errPkg.message.includes('tikz'));

  // Forbidden file-inclusion command on line 3
  const errInput = assertThrows(
    () => latexSubsetToMarkdown('A\nB\n\\input{/etc/passwd}'),
    LatexSubsetError,
  );
  assertEquals(errInput.line, 3);

  // Unclosed display math \[ on line 2
  const errMath = assertThrows(
    () => latexSubsetToMarkdown('Formül:\n\\[ E = mc^2'),
    LatexSubsetError,
  );
  assertEquals(errMath.line, 2);
});

Deno.test('validateMarkdownForRender catches unclosed display math and code fences with line numbers', () => {
  validateMarkdownForRender('# Başlık\n\n$$\nE = mc^2\n$$\n\n```py\nprint(1)\n```');

  const mathErr = assertThrows(
    () => validateMarkdownForRender('# Başlık\n\n$$\n\\int_0^1 x\\,dx'),
    LatexSubsetError,
  );
  assertEquals(mathErr.line, 3);

  const fenceErr = assertThrows(
    () => validateMarkdownForRender('Satır 1\n```ts\nconst x = 1;'),
    LatexSubsetError,
  );
  assertEquals(fenceErr.line, 2);
});
