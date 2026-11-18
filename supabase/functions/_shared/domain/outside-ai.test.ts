import { assert, assertEquals } from 'jsr:@std/assert@1';
import { handoffLaunch, handoffPrompt, normaliseHandoffCode, outsideAiKindOf, outsideAiName } from './outside-ai.ts';

Deno.test('a client is known by the name it gives itself', () => {
  assertEquals(outsideAiKindOf('claude-ai'), 'claude');
  assertEquals(outsideAiKindOf('claude-code'), 'claude_code');
  assertEquals(outsideAiKindOf('Claude Code'), 'claude_code');
  assertEquals(outsideAiKindOf('openai-mcp'), 'chatgpt');
  assertEquals(outsideAiKindOf('gemini-cli-mcp-client'), 'gemini');
  assertEquals(outsideAiKindOf('cursor-vscode'), 'cursor');
  assertEquals(outsideAiKindOf('codex-mcp-client'), 'codex');
  assertEquals(outsideAiKindOf('mcp-inspector'), 'other');
  assertEquals(outsideAiKindOf(null), 'other');
});

Deno.test('the student\'s own name comes first', () => {
  assertEquals(outsideAiName({ label: 'Masaüstü', kind: 'claude' }), 'Masaüstü');
  assertEquals(outsideAiName({ label: null, kind: 'chatgpt' }), 'ChatGPT');
  assertEquals(outsideAiName({ label: null, kind: 'other', clientName: 'mcp-inspector' }), 'mcp-inspector');
});

Deno.test('a code typed loosely is read strictly', () => {
  assertEquals(normaliseHandoffCode(' k7m-2qx '), 'K7M2QX');
  assertEquals(normaliseHandoffCode('K7M2QO'), 'K7M2Q0');
  assertEquals(normaliseHandoffCode('K7M2'), null);
  assertEquals(normaliseHandoffCode('K7M2QU'), null);
});

Deno.test('the prompt carries the code and the start of the question', () => {
  const prompt = handoffPrompt('K7M2QX', 'K1 konusundan   mini sınav hazırla');
  assert(prompt.startsWith('Tekrar devri K7M2QX: K1 konusundan mini sınav hazırla'));
  assert(prompt.includes('open_handoff'));
  assert(handoffPrompt('K7M2QX', 'x'.repeat(1000)).length < 500);
});

Deno.test('web apps open with the question, terminals get a command', () => {
  const prompt = handoffPrompt('K7M2QX', "Carnot'u anlat");
  assert(handoffLaunch('claude', prompt).url?.startsWith('https://claude.ai/new?q=Tekrar%20devri%20K7M2QX'));
  assert(handoffLaunch('chatgpt', prompt).url?.startsWith('https://chatgpt.com/?q='));
  const code = handoffLaunch('claude_code', prompt);
  assertEquals(code.url, null);
  assert(code.copy.startsWith("claude 'Tekrar devri K7M2QX: Carnot'\\''u anlat"));
  assertEquals(handoffLaunch('cursor', prompt).copy, prompt);
});
