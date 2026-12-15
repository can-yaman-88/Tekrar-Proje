// call_mcp_tool and mcp_refresh: the outside tools the student connected.
//
// A server's tool list is asked for when the student taps "Yenile" (or the
// first time a call needs it) and kept on its row; the prompt lists the
// enabled servers' allowed tools from there. A call names a server and a
// tool from that list — anything else is refused before a byte is sent —
// and its answer comes back to the model as data, capped.
import {
  type AssistantMcpRefreshResponse,
  type AssistantStep,
  type McpTool,
  McpToolCatalogSchema,
} from '../../_shared/contracts/assistant.contract.ts';
import type { Json } from '../../_shared/database.types.ts';
import { HttpError } from '../../_shared/errors.ts';
import { promptAttribute, sanitiseForPrompt } from '../../_shared/llm/guards.ts';
import type { TypedClient } from '../../_shared/supabase.ts';
import { describeArguments, McpError, parseArguments, withMcpSession } from '../outside/mcp-client.ts';
import { resultBlock } from '../prompt.ts';
import { describeFailure, type ToolContext } from './context.ts';

const MAX_CALLS_PER_STEP = 3;
const CALL_TIMEOUT_MS = 20_000;
const REFRESH_TIMEOUT_MS = 15_000;
const MAX_PROMPT_TOOLS = 40;
const MAX_PROMPT_CHARS = 5_000;

export interface McpServer {
  id: string;
  name: string;
  label: string;
  url: string;
  transport: 'streamable_http' | 'sse';
  allowedTools: string[] | null;
  tools: McpTool[];
  lastError: string | null;
}

/** The student's enabled servers, with the tools they allow. */
export async function loadMcpServers(user: TypedClient): Promise<McpServer[]> {
  const { data, error } = await user
    .from('assistant_mcp_servers')
    .select('id, name, label, url, transport, allowed_tools, tool_catalog, last_error')
    .eq('enabled', true)
    .order('name');
  if (error) throw new HttpError('internal', 'Database error during load mcp servers.', { cause: error });
  return data.map((row) => {
    const catalog = McpToolCatalogSchema.safeParse(row.tool_catalog);
    const allowed = row.allowed_tools;
    return {
      id: row.id,
      name: row.name,
      label: row.label,
      url: row.url,
      transport: row.transport === 'sse' ? 'sse' : 'streamable_http',
      allowedTools: allowed,
      tools: (catalog.success ? catalog.data : []).filter((tool) => allowed === null || allowed.includes(tool.name)),
      lastError: row.last_error,
    };
  });
}

/** MCP TOOLS in the prompt: server.tool | what it does | its arguments. */
export function mcpPromptLines(servers: readonly McpServer[]): string[] {
  const lines: string[] = [];
  let used = 0;
  for (const server of servers) {
    if (server.tools.length === 0) {
      lines.push(`${server.name} (${server.label}): araç listesi yok${server.lastError ? ` — son hata: ${sanitiseForPrompt(server.lastError, 160)}` : ' — Ayarlar\'dan "Yenile" gerekebilir'}`);
      continue;
    }
    for (const tool of server.tools) {
      if (lines.length >= MAX_PROMPT_TOOLS || used > MAX_PROMPT_CHARS) {
        lines.push('(… diğer araçlar listeye sığmadı)');
        return lines;
      }
      const line = `${server.name}.${tool.name} | ${sanitiseForPrompt(tool.description || '-', 220)} | ${describeArguments(tool.inputSchema)}`;
      used += line.length;
      lines.push(line);
    }
  }
  return lines;
}

async function tokenOf(service: TypedClient, userId: string, serverId: string): Promise<string | null> {
  const { data, error } = await service.rpc('read_mcp_server_token', { p_user_id: userId, p_server_id: serverId });
  if (error) throw new HttpError('internal', 'Database error during read mcp token.', { cause: error });
  return typeof data === 'string' && data.length > 0 ? data : null;
}

export async function runMcpCalls(
  ctx: ToolContext,
  calls: AssistantStep['mcpCalls'],
  servers: readonly McpServer[],
  done: Set<string>,
): Promise<string[]> {
  if (calls.length === 0) return [];
  const blocks: string[] = [];
  for (const call of calls.slice(0, MAX_CALLS_PER_STEP)) {
    const name = `${call.server}.${call.tool}`;
    const key = `mcp:${name}:${call.argumentsJson}`;
    if (done.has(key)) continue;
    done.add(key);
    const server = servers.find((row) => row.name === call.server);
    const tool = server?.tools.find((row) => row.name === call.tool);
    if (!server || !tool) {
      blocks.push(resultBlock(`call_mcp_tool ${sanitiseForPrompt(name, 100)}`, ['Böyle bir araç MCP TOOLS listesinde yok; çağrılmadı.']));
      continue;
    }
    if (ctx.deadline - Date.now() < CALL_TIMEOUT_MS + 10_000) {
      blocks.push(resultBlock(`call_mcp_tool ${name}`, ['Bu cevapta araç çağırmaya süre kalmadı.']));
      continue;
    }
    try {
      const args = parseArguments(call.argumentsJson, tool.inputSchema);
      const block = await ctx.answer.run('call_mcp_tool', `🔌 ${server.label}: ${tool.name}`, [], async () => {
        const token = await tokenOf(ctx.service, ctx.userId, server.id);
        const result = await withMcpSession(
          { url: server.url, transport: server.transport, token, timeoutMs: CALL_TIMEOUT_MS },
          (session) => session.callTool(tool.name, args),
        );
        return {
          value: [
            `[call_mcp_tool ${name}${result.isError ? ' — araç hata döndürdü' : ''}]`,
            `<tool_output server="${promptAttribute(server.name, 80)}" tool="${promptAttribute(tool.name, 80)}">`,
            sanitiseForPrompt(result.text, 8_000),
            result.truncated ? '(… cevabın devamı kesildi)' : '',
            '</tool_output>',
          ]
            .filter(Boolean)
            .join('\n'),
          detail: `${result.text.length.toLocaleString('tr-TR')} karakter${result.isError ? ' · araç hata bildirdi' : ''}`,
          tone: result.isError ? ('warning' as const) : ('info' as const),
        };
      });
      blocks.push(block);
    } catch (error) {
      blocks.push(resultBlock(`call_mcp_tool ${name}`, [`çağrılamadı: ${error instanceof McpError ? error.message : describeFailure(error)}`]));
    }
  }
  return blocks;
}

/** "Yenile": asks the server what it offers now, and keeps the answer (or the error) on its row. */
export async function refreshMcpServer(
  deps: { service: TypedClient; user: TypedClient; userId: string },
  serverId: string,
): Promise<AssistantMcpRefreshResponse> {
  const { data: row, error } = await deps.user
    .from('assistant_mcp_servers')
    .select('id, url, transport')
    .eq('id', serverId)
    .maybeSingle();
  if (error) throw new HttpError('internal', 'Database error during load mcp server.', { cause: error });
  if (!row) throw new HttpError('not_found', 'MCP bağlantısı bulunamadı.');

  let tools: McpTool[] = [];
  let problem: string | null = null;
  try {
    const token = await tokenOf(deps.service, deps.userId, row.id);
    tools = await withMcpSession(
      { url: row.url, transport: row.transport === 'sse' ? 'sse' : 'streamable_http', token, timeoutMs: REFRESH_TIMEOUT_MS },
      (session) => session.listTools(),
    );
  } catch (cause) {
    problem = (cause instanceof McpError ? cause.message : 'Sunucuya ulaşılamadı.').slice(0, 500);
  }
  const { error: saveError } = await deps.service
    .from('assistant_mcp_servers')
    .update({
      ...(problem === null ? { tool_catalog: tools as unknown as Json } : {}),
      last_checked_at: new Date().toISOString(),
      last_error: problem,
    })
    .eq('id', row.id)
    .eq('user_id', deps.userId)
    // The address changed while it was asked: the answer belongs to the old one.
    .eq('url', row.url);
  if (saveError) throw new HttpError('internal', 'Database error during save mcp tools.', { cause: saveError });
  return { serverId: row.id, tools, error: problem };
}
