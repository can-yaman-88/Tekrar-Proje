import type mermaidType from 'mermaid';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

/** The languages the reader colours, each loaded the first time a block of it is shown. */
const LANGUAGES: Record<string, () => Promise<{ default: unknown }>> = {
  python: () => import('highlight.js/lib/languages/python'),
  javascript: () => import('highlight.js/lib/languages/javascript'),
  typescript: () => import('highlight.js/lib/languages/typescript'),
  c: () => import('highlight.js/lib/languages/c'),
  cpp: () => import('highlight.js/lib/languages/cpp'),
  java: () => import('highlight.js/lib/languages/java'),
  matlab: () => import('highlight.js/lib/languages/matlab'),
  sql: () => import('highlight.js/lib/languages/sql'),
  bash: () => import('highlight.js/lib/languages/bash'),
  json: () => import('highlight.js/lib/languages/json'),
  r: () => import('highlight.js/lib/languages/r'),
  rust: () => import('highlight.js/lib/languages/rust'),
  go: () => import('highlight.js/lib/languages/go'),
  csharp: () => import('highlight.js/lib/languages/csharp'),
  latex: () => import('highlight.js/lib/languages/latex'),
  xml: () => import('highlight.js/lib/languages/xml'),
  css: () => import('highlight.js/lib/languages/css'),
  yaml: () => import('highlight.js/lib/languages/yaml'),
  verilog: () => import('highlight.js/lib/languages/verilog'),
};

/**
 * A fenced code block, coloured for its language once highlight.js (and that
 * one language) has loaded — the text shows plain until then. highlight.js
 * escapes what it is given, so nothing of the note runs as markup.
 */
export function CodeBlock({ language, code, children }: { language: string | null; code: string; children: ReactNode }) {
  const ref = useRef<HTMLElement | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const load = language ? LANGUAGES[language] : undefined;
    if (!language || !load) return;
    let alive = true;
    void (async () => {
      const [{ default: hljs }, module] = await Promise.all([import('highlight.js/lib/core'), load()]);
      if (!hljs.getLanguage(language)) hljs.registerLanguage(language, module.default as Parameters<typeof hljs.registerLanguage>[1]);
      if (!alive || !ref.current) return;
      ref.current.innerHTML = hljs.highlight(code, { language, ignoreIllegals: true }).value;
      setDone(true);
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [code, language]);
  return (
    <pre className="code-block" data-language={language ?? undefined}>
      {language ? <span className="code-block-language">{language}</span> : null}
      <code ref={ref} className={done ? 'hljs' : undefined}>
        {children}
      </code>
    </pre>
  );
}

let mermaidReady: Promise<typeof mermaidType> | null = null;

/** Mermaid, loaded once — only when a note has a diagram — with its strict security (no scripts, no HTML labels). */
function loadMermaid(dark: boolean) {
  mermaidReady ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', fontFamily: 'inherit' });
    return mermaid;
  });
  return mermaidReady;
}

/** A ```mermaid block drawn as its diagram; a diagram that does not parse shows its text and why. */
export function MermaidBlock({ code }: { code: string }) {
  const id = `mermaid-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const box = useRef<HTMLDivElement | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const dark = document.documentElement.classList.contains('dark');
    void loadMermaid(dark)
      .then((mermaid) => mermaid.render(id, code))
      .then(({ svg }) => {
        if (alive && box.current) {
          box.current.innerHTML = svg;
          setProblem(null);
        }
      })
      .catch((error: unknown) => {
        if (alive) setProblem(error instanceof Error ? error.message.split('\n')[0] ?? 'Diyagram çizilemedi.' : 'Diyagram çizilemedi.');
        document.getElementById(id)?.remove();
      });
    return () => {
      alive = false;
    };
  }, [code, id]);
  return (
    <div className="mermaid-block">
      <div ref={box} className="flex justify-center overflow-x-auto" aria-label="Mermaid diyagramı" role="img" />
      {problem ? (
        <>
          <p className="text-xs text-danger">Diyagram çizilemedi: {problem}</p>
          <pre className="code-block">
            <code>{code}</code>
          </pre>
        </>
      ) : null}
    </div>
  );
}
