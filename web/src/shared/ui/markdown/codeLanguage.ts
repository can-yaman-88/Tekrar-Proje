/** The names a fenced block's language goes by, as the reader colours them. */
const ALIASES: Record<string, string> = {
  py: 'python',
  js: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  'c++': 'cpp',
  h: 'c',
  m: 'matlab',
  octave: 'matlab',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  cs: 'csharp',
  tex: 'latex',
  html: 'xml',
  yml: 'yaml',
  vhdl: 'verilog',
};

export const languageOf = (className: string | undefined): string | null => {
  const raw = /language-([\w+#-]+)/.exec(className ?? '')?.[1]?.toLowerCase() ?? null;
  return raw ? (ALIASES[raw] ?? raw) : null;
};
