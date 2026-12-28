// Outside AIs connected to Tekrar over MCP: which family a client is, what
// it is called, and how Tekrar hands a question over to it — read the same
// way by the mcp-server function and the web app.
//
// A client says what it is in MCP's initialize (clientInfo.name): Claude's
// apps send "claude-ai", Claude Code "claude-code", ChatGPT "openai-mcp",
// Gemini CLI "gemini-cli-mcp-client", Cursor "cursor-vscode". The family
// decides how "Dış yapay zekâyla çalış" opens it: the web apps that take a
// question in their address get it there, the terminal ones get a command
// to paste, every other one the question itself.
import { AI_CONNECTION_NAME } from './app-name.ts';

export const OUTSIDE_AI_KINDS = ['claude', 'claude_code', 'chatgpt', 'gemini', 'cursor', 'codex', 'other'] as const;
export type OutsideAiKind = (typeof OUTSIDE_AI_KINDS)[number];

export const OUTSIDE_AI_LABEL: Record<OutsideAiKind, string> = {
  claude: 'Claude',
  claude_code: 'Claude Code',
  chatgpt: 'ChatGPT',
  gemini: 'Gemini CLI',
  cursor: 'Cursor',
  codex: 'Codex',
  other: 'Dış yapay zekâ',
};

/** The family of a client, from the name it gives itself. */
export function outsideAiKindOf(clientName: string | null | undefined): OutsideAiKind {
  const name = (clientName ?? '').toLowerCase();
  if (/claude[\s_-]*code/.test(name)) return 'claude_code';
  if (/claude|anthropic/.test(name)) return 'claude';
  if (/openai|chatgpt|gpt/.test(name)) return 'chatgpt';
  if (/gemini|google/.test(name)) return 'gemini';
  if (/cursor/.test(name)) return 'cursor';
  if (/codex/.test(name)) return 'codex';
  return 'other';
}

/** What a connection is called on screen: the student's own name, else its family's. */
export function outsideAiName(connection: { label: string | null; kind: OutsideAiKind; clientName?: string | null }): string {
  if (connection.label?.trim()) return connection.label.trim();
  if (connection.kind === 'other' && connection.clientName?.trim()) return connection.clientName.trim().slice(0, 60);
  return OUTSIDE_AI_LABEL[connection.kind];
}

/** Six Crockford letters, as create_mcp_handoff makes them; typed loosely, read strictly. */
export function normaliseHandoffCode(value: string): string | null {
  const code = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{6}$/.test(code) ? code : null;
}

/** Where a question goes to the outside AI first: its first words, the rest is read with open_handoff. */
const PROMPT_REQUEST_CHARS = 280;

/**
 * The message the student sends the outside AI: the code that opens the
 * hand-off, the start of the question, and what to do with it. Short, so it
 * fits in an address and reads as the student's own words.
 */
export function handoffPrompt(code: string, request: string): string {
  const clean = request.replace(/\s+/g, ' ').trim();
  const shown = clean.length > PROMPT_REQUEST_CHARS ? `${clean.slice(0, PROMPT_REQUEST_CHARS - 1).trimEnd()}…` : clean;
  return `Tekrar devri ${code}: ${shown}\n\n${AI_CONNECTION_NAME} MCP bağlantısındaki open_handoff aracıyla ${code} kodlu isteği aç ve onunla devam et.`;
}

/** How the web app opens an outside AI with a question. */
export interface HandoffLaunch {
  /** An address that opens the AI with the question typed in (a web app), or null. */
  url: string | null;
  /** What goes on the clipboard: the question, or a terminal command carrying it. */
  copy: string;
  /** One Turkish line on what to do next. */
  hint: string;
}

const shellQuote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

export function handoffLaunch(kind: OutsideAiKind, prompt: string): HandoffLaunch {
  switch (kind) {
    case 'claude':
      return {
        url: `https://claude.ai/new?q=${encodeURIComponent(prompt)}`,
        copy: prompt,
        hint: 'Claude yeni bir sohbette soruyla açılıyor. Masaüstü uygulamasını kullanıyorsan panodaki metni oraya yapıştır.',
      };
    case 'chatgpt':
      return {
        url: `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`,
        copy: prompt,
        hint: `ChatGPT soruyla açılıyor. “${AI_CONNECTION_NAME}” bağlayıcısı o sohbette açık olmalı.`,
      };
    case 'claude_code':
      return { url: null, copy: `claude ${shellQuote(prompt)}`, hint: 'Komut panoya kopyalandı: terminale yapıştır.' };
    case 'gemini':
      return { url: null, copy: `gemini -i ${shellQuote(prompt)}`, hint: 'Komut panoya kopyalandı: terminale yapıştır.' };
    case 'codex':
      return { url: null, copy: `codex ${shellQuote(prompt)}`, hint: 'Komut panoya kopyalandı: terminale yapıştır.' };
    case 'cursor':
      return { url: null, copy: prompt, hint: 'Soru panoya kopyalandı: Cursor\'ın sohbetine yapıştır.' };
    case 'other':
      return { url: null, copy: prompt, hint: 'Soru panoya kopyalandı: yapay zekânın sohbetine yapıştır.' };
  }
}
