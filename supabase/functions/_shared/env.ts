import { z } from 'zod';

const EnvSchema = z
  .object({
    SUPABASE_URL: z.url(),
    SUPABASE_ANON_KEY: z.string().min(1),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
    LLM_PROVIDER: z.enum(['openai', 'openrouter', 'gemini']).default('openai'),
    LLM_MODEL: z.string().min(1).optional(),
    /**
     * Who may use the deployment's own provider key when they have none of
     * their own: user ids, separated by commas. Unset, everyone may (a
     * one-student deployment). Set — even empty — only the listed accounts
     * may; everyone else uses their own key from Settings, so opening Tekrar
     * to many students never bills the owner's key.
     */
    LLM_PROJECT_KEY_USERS: z.string().optional(),
    /**
     * An OpenAI-compatible address in place of the provider's own (openai,
     * openrouter): a gateway of the deployment's choosing, or a local test
     * server. Unset, the provider's address is used.
     */
    LLM_BASE_URL: z.url().optional(),
    /**
     * How long one model answer may take, retries included, where the app
     * waits for the response (check-in, weekly plan, syllabus). Reasoning
     * models routinely need 30–90 s. Keep it well under the app's own wait
     * (FUNCTION_TIMEOUT_MS in web/src/shared/api/supabase/functions.ts and in
     * the phone app, 140 s; phones on an older build wait 120 s), so the student hears why it
     * failed instead of a dropped request. The assistant does not use it: its
     * answer is watched on its row and runs against EDGE_WALL_CLOCK_MS.
     */
    LLM_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(390_000).default(105_000),
    /**
     * How long one Edge Function invocation may live on this deployment:
     * 150 s on Supabase's Free plan, 400 s on paid plans. The assistant spends
     * up to this, less a margin, on one answer — set it to 400000 on a paid
     * project and slow reasoning models get almost seven minutes.
     */
    EDGE_WALL_CLOCK_MS: z.coerce.number().int().min(60_000).max(400_000).default(150_000),
    /**
     * How the runtime hands requests to workers. per_worker (Supabase's
     * hosted platform, and `functions serve` by default): requests share a
     * worker, whose clock started when it did and which stops taking new
     * requests halfway through its life. oneshot: every request gets a worker
     * of its own. The assistant times its answers by it and hands a long one
     * on to a fresh worker between steps (assistant-chat/relay.ts).
     */
    EDGE_RUNTIME_POLICY: z.enum(['per_worker', 'oneshot']).default('per_worker'),
    /**
     * Where the assistant sends an answer it hands on: its own address.
     * Defaults to SUPABASE_URL/functions/v1/assistant-chat; set it only when
     * the function is served somewhere else (a local test server).
     */
    ASSISTANT_RELAY_URL: z.url().optional(),
    /**
     * Ceiling on the answer, in tokens. Sent explicitly because gateways that
     * bill per reservation (OpenRouter) otherwise reserve the model's whole
     * output window — tens of thousands of tokens — and reject the request
     * outright when the balance cannot cover a reservation that size. Our
     * answers are small structured JSON; 8k is already generous.
     */
    LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(512).max(32_000).default(8_192),
    OPENAI_API_KEY: z.string().min(1).optional(),
    OPENROUTER_API_KEY: z.string().min(1).optional(),
    GEMINI_API_KEY: z.string().min(1).optional(),
    /**
     * The assistant's web search. Without either key it still searches —
     * Wikipedia and the open academic indexes (OpenAlex, arXiv) need none —
     * but a general web index finds course notes and forum answers too.
     * Brave is tried first when both are set.
     */
    BRAVE_SEARCH_API_KEY: z.string().min(1).optional(),
    TAVILY_API_KEY: z.string().min(1).optional(),
    /**
     * The MAS Gmail radar's OAuth client (gmail.readonly), for a deployment
     * that offers one to every student. A student's own client, stored in
     * Vault from the MAS page (set_gmail_client), takes precedence.
     */
    GMAIL_CLIENT_ID: z.string().min(1).optional(),
    GMAIL_CLIENT_SECRET: z.string().min(1).optional(),
    /**
     * Optional base URLs for Google APIs and OAuth token endpoint (used in
     * integration tests against a local mock server; default to real Google).
     */
    GOOGLE_API_BASE_URL: z.url().optional(),
    GOOGLE_OAUTH_BASE_URL: z.url().optional(),
    /**
     * The web app's public address ("https://tekrar.example.com"): the MCP
     * server's answers link to it, and its pages are the ones a browser lets
     * call the functions. Unset, answers carry no link and every site may call.
     */
    TEKRAR_WEB_URL: z.url().optional(),
    /**
     * More sites that may call the functions from a browser, separated by
     * commas; TEKRAR_WEB_URL's own is always one of them. With neither set,
     * every site may (_shared/cors.ts).
     */
    TEKRAR_ALLOWED_ORIGINS: z.string().optional(),
    /**
     * The MCP server's own public address, as outside AIs reach it. Defaults
     * to SUPABASE_URL/functions/v1/mcp-server, which is right on the hosted
     * platform; set it locally, where SUPABASE_URL is the internal gateway.
     * The sign-in server is the same origin's /auth/v1.
     */
    MCP_SERVER_URL: z.url().optional(),
  });
// The provider key is deliberately not required above: students supply their
// own from Settings, and a deployment may have none of its own. The
// missing-key error is raised by the call instead, where it can name the
// provider and tell the student where to fix it.

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

/** Parsed once per isolate; a misconfigured deploy fails loudly on first request. */
export function getEnv(): Env {
  cached ??= EnvSchema.parse(Deno.env.toObject());
  return cached;
}
