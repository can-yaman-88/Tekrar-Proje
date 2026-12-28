import { type ContextRef, type ContextRefKind } from '@contracts/assistant.contract';
import { AI_CONNECTION_NAME, APP_NAME } from '@domain/app-name';
import { nextRefTag } from '@domain/ref-tags';
import { type OutsideAiKind } from '@domain/outside-ai';
import { env } from '@shared/config';

export {
  handoffLaunch,
  handoffPrompt,
  type HandoffLaunch,
  OUTSIDE_AI_KINDS,
  OUTSIDE_AI_LABEL,
  type OutsideAiKind,
  outsideAiKindOf,
  outsideAiName,
} from '@domain/outside-ai';

/** One outside AI the student approved (an OAuth client of Supabase Auth). */
export interface OutsideConnection {
  id: string;
  clientId: string;
  clientName: string;
  kind: OutsideAiKind;
  /** The student's own name for it; null shows the family's. */
  label: string | null;
  /** What Tekrar calls it on screen. */
  name: string;
  /** Off: it reads and advises; every change it asks for is refused. */
  canWrite: boolean;
  lastSeenAt: string;
  createdAt: string;
}

/** An approval that has not called yet: Supabase knows it, Tekrar has no row of it. */
export interface PendingGrant {
  clientId: string;
  name: string;
  grantedAt: string;
}

/** An async question Claude left for the student ("Claude soruyor"). */
export interface StudentQuestion {
  id: string;
  text: string;
  options: string[];
  rows: string[];
  urgent: boolean;
  actor: string;
  answerText: string | null;
  answeredOption: string | null;
  answeredAt: string | null;
  createdAt: string;
}

/**
 * How long a suggestion or a question stands in front of the student. After
 * a week it leaves Bugün and the menu's marks by itself; it stays where it
 * was made (the conversation, the Dış Asistan page) and can still be used there.
 */
export const SUGGESTION_DAYS = 7;

export const isFresh = (createdAt: string, nowMs: number = Date.now()): boolean =>
  !(nowMs - Date.parse(createdAt) > SUGGESTION_DAYS * 86_400_000);

/** The questions still worth asking on Bugün: unanswered, and not older than a week. */
export const openQuestions = (questions: readonly StudentQuestion[], nowMs: number = Date.now()): StudentQuestion[] =>
  questions.filter((row) => row.answeredAt === null && isFresh(row.createdAt, nowMs));

export type HandoffStatus = 'open' | 'claimed' | 'done';

/** A question handed from Tekrar to an outside AI, tracked across open/claimed/done. */
export interface OutsideHandoff {
  id: string;
  code: string;
  request: string;
  status: HandoffStatus;
  threadId: string;
  claimedByLabel: string | null;
  claimedAt: string | null;
  doneSummary: string | null;
  doneAt: string | null;
  createdAt: string;
}

export interface ClaudeBoardSection {
  id: string;
  title: string | null;
  markdown: string;
}

/** The student's single pinned Claude board ("Claude panosu"). */
export interface ClaudeBoard {
  markdown: string;
  sections: ClaudeBoardSection[];
  version: number;
  actor: string;
  createdAt: string;
  updatedAt: string;
}

/** A prior archived revision of the pinned Claude board. */
export interface ClaudeBoardVersion {
  id: string;
  version: number;
  markdown: string;
  sections: ClaudeBoardSection[];
  actor: string;
  createdAt: string;
}

export function handoffStatusOf(value: string): HandoffStatus {
  if (value === 'claimed' || value === 'done') return value;
  return 'open';
}

export function parseStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

export function parseBoardSections(raw: unknown): ClaudeBoardSection[] {
  if (!Array.isArray(raw)) return [];
  const out: ClaudeBoardSection[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : typeof rec.key === 'string' ? rec.key.trim() : '';
    const title = typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : null;
    const markdown = typeof rec.markdown === 'string' ? rec.markdown : '';
    if (id) out.push({ id, title, markdown });
  }
  return out;
}

/** The address outside AIs reach Tekrar at: the mcp-server function of this project. */
export const MCP_SERVER_URL = `${env.VITE_SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/mcp-server`;

/** A row a question points at, as the assistant's links name it ("Asistana sor"). */
export interface HandoffRef {
  kind: Exclude<ContextRefKind, 'file'>;
  id: string;
}

/**
 * The rows with the tags the question's text uses for them — the first topic
 * "K1", the first mistake "H1", as the assistant's composer numbers them —
 * so the outside AI reads them as its own handles (open_handoff swaps them).
 */
export function taggedRefs(refs: readonly HandoffRef[]): ContextRef[] {
  const out: ContextRef[] = [];
  for (const ref of refs) {
    if (out.some((row) => row.kind === ref.kind && row.id === ref.id)) continue;
    out.push({ kind: ref.kind, id: ref.id, tag: nextRefTag(ref.kind, out.map((row) => row.tag)) });
  }
  return out;
}

/** "Claude ile" for the one AI connected, "Dış YZ ile" otherwise. */
export function outsideButtonLabel(connections: readonly Pick<OutsideConnection, 'name'>[] | undefined): string {
  const only = connections?.length === 1 ? connections.at(0) : undefined;
  return only ? `${only.name} ile` : 'Dış YZ ile';
}

/** "az önce", "12 dk önce", "3 sa önce", "2 gün önce". */
export function seenLabel(timestamp: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(timestamp)) / 60_000));
  if (minutes < 2) return 'az önce';
  if (minutes < 60) return `${minutes} dk önce`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} sa önce`;
  return `${Math.round(hours / 24)} gün önce`;
}

/** How each family is connected: where its settings are and what to paste there. */
export interface SetupGuide {
  kind: OutsideAiKind;
  title: string;
  steps: string[];
  /** A command or a config to copy, with the server's address in it. */
  snippet: string | null;
}

export function setupGuides(url: string = MCP_SERVER_URL): SetupGuide[] {
  return [
    {
      kind: 'claude',
      title: 'Claude (claude.ai ve masaüstü)',
      steps: [
        'Ayarlar → Connectors (Bağlayıcılar) → "Add custom connector".',
        `Ad: ${AI_CONNECTION_NAME} (uygulamanın eski adı; bağlantı bu adı taşır) · Adres: aşağıdaki adres. "Add" de, sonra "Connect".`,
        `Açılan ${APP_NAME} sayfasında izin ver. Sohbette araçlar menüsünden “${AI_CONNECTION_NAME}” bağlantısını aç.`,
      ],
      snippet: url,
    },
    {
      kind: 'chatgpt',
      title: 'ChatGPT',
      steps: [
        'Settings → Apps & Connectors → Advanced settings → Developer mode\'u aç.',
        `"Create" → Ad: ${AI_CONNECTION_NAME} (uygulamanın eski adı; bağlantı bu adı taşır) · MCP Server URL: aşağıdaki adres · Authentication: OAuth.`,
        `Açılan ${APP_NAME} sayfasında izin ver. Sohbette "+" → Developer mode → ${AI_CONNECTION_NAME}.`,
        'Developer mode\'u göremiyorsan üyeliğin buna izin vermiyor demektir; bazı üyelikler yalnız okumaya izin verir.',
      ],
      snippet: url,
    },
    {
      kind: 'claude_code',
      title: 'Claude Code',
      steps: ['Terminalde komutu çalıştır, sonra Claude Code içinde /mcp → tekrar → Authenticate.'],
      snippet: `claude mcp add --transport http tekrar ${url}`,
    },
    {
      kind: 'gemini',
      title: 'Gemini CLI',
      steps: ['~/.gemini/settings.json dosyasına ekle, sonra Gemini CLI içinde /mcp auth tekrar.'],
      snippet: JSON.stringify({ mcpServers: { tekrar: { httpUrl: url } } }, null, 2),
    },
    {
      kind: 'cursor',
      title: 'Cursor',
      steps: ['~/.cursor/mcp.json dosyasına ekle; Cursor Settings → MCP\'de tekrar yazan satırdaki "Needs login"e tıkla.'],
      snippet: JSON.stringify({ mcpServers: { tekrar: { url } } }, null, 2),
    },
    {
      kind: 'other',
      title: 'Diğerleri (Codex, VS Code, MCP Inspector…)',
      steps: ['Streamable HTTP sunucusu olarak bu adresi ekle; giriş yöntemi OAuth (dinamik istemci kaydı). Gerisini istemci kendisi yapar.'],
      snippet: url,
    },
  ];
}
