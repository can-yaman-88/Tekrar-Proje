import { assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { authServerUrl, claimsOf, clientIdOf, metadataUrl, protectedResourceMetadata, serverUrl, unauthorized } from './auth.ts';

const env = { SUPABASE_URL: 'https://abc.supabase.co', MCP_SERVER_URL: undefined };

const tokenWith = (claims: Record<string, unknown>) => {
  const part = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(claims)))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `eyJhbGciOiJFUzI1NiJ9.${part}.signature`;
};

Deno.test('the server and its sign-in server are addressed on the project', () => {
  assertEquals(serverUrl(env), 'https://abc.supabase.co/functions/v1/mcp-server');
  assertEquals(authServerUrl(env), 'https://abc.supabase.co/auth/v1');
  assertEquals(metadataUrl(env), 'https://abc.supabase.co/functions/v1/mcp-server/.well-known/oauth-protected-resource');
  assertEquals(protectedResourceMetadata(env).authorization_servers, ['https://abc.supabase.co/auth/v1']);
});

Deno.test('a local server names its own public address', () => {
  const local = { SUPABASE_URL: 'http://kong:8000', MCP_SERVER_URL: 'http://127.0.0.1:54321/functions/v1/mcp-server/' };
  assertEquals(serverUrl(local), 'http://127.0.0.1:54321/functions/v1/mcp-server');
  assertEquals(authServerUrl(local), 'http://127.0.0.1:54321/auth/v1');
});

Deno.test('the client a token was issued to is its client_id claim; a plain session is "direct"', () => {
  assertEquals(clientIdOf(claimsOf(tokenWith({ sub: 'u', client_id: '9b1c-claude' }))), '9b1c-claude');
  assertEquals(clientIdOf(claimsOf(tokenWith({ sub: 'u' }))), 'direct');
  assertEquals(clientIdOf(claimsOf('not-a-jwt')), 'direct');
  assertEquals(claimsOf(tokenWith({ name: 'Çağrı Öğüt' })).name, 'Çağrı Öğüt');
});

Deno.test('401 says where to sign in', () => {
  const response = unauthorized(env, false);
  assertEquals(response.status, 401);
  assertMatch(response.headers.get('WWW-Authenticate') ?? '', /^Bearer resource_metadata="https:\/\/abc\.supabase\.co\/functions\/v1\/mcp-server\/\.well-known\/oauth-protected-resource"$/);
  assertMatch(unauthorized(env, true).headers.get('WWW-Authenticate') ?? '', /error="invalid_token"/);
});
