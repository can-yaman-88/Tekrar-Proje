import { APP_NAME } from './domain/app-name.ts';
import { HttpError } from './errors.ts';
import type { TypedClient } from './supabase.ts';

/** How often each LLM-backed action may run per student. Generous for a person, tight for a loop. */
export const RATE_LIMITS = {
  checkin: { limit: 20, windowSeconds: 3600, message: 'Bir saatte en fazla 20 değerlendirme işlenebilir. Biraz sonra tekrar dene.' },
  syllabus: { limit: 10, windowSeconds: 3600, message: 'Bir saatte en fazla 10 izlence işlenebilir. Biraz sonra tekrar dene.' },
  // Every preview counts: steering a week is a few tries, not one.
  weekly_plan: { limit: 20, windowSeconds: 3600, message: 'Haftalık planı bir saatte en fazla 20 kez önizleyebilirsin.' },
  llm_models: { limit: 30, windowSeconds: 3600, message: 'Model listesi çok sık istendi. Biraz sonra tekrar dene.' },
  llm_test: { limit: 10, windowSeconds: 3600, message: 'Bir saatte en fazla 10 model denemesi yapılabilir.' },
  // A conversation is many short questions; each answer is up to four model calls.
  assistant: { limit: 60, windowSeconds: 3600, message: 'Asistana bir saatte en fazla 60 soru sorulabilir. Biraz sonra tekrar dene.' },
  // Reading the library's text layers: free, but a loop would keep a worker busy.
  file_index: { limit: 600, windowSeconds: 3600, message: 'Dosyalar çok sık okundu. Biraz sonra tekrar denenecek.' },
  // A vision model reading a file: paid, so counted like a question.
  file_scan: { limit: 40, windowSeconds: 3600, message: 'Bir saatte en fazla 40 dosya taranabilir. Biraz sonra tekrar dene.' },
  // Cards written by a model: the mistake book's, a quiz's twins, a bad card rewritten or split.
  cards: { limit: 60, windowSeconds: 3600, message: 'Bir saatte en fazla 60 kez kart yazdırılabilir. Biraz sonra tekrar dene.' },
  // Kokpit and Yarış Mühendisi: a focus note before a session, a question and a label after it.
  session_coach: { limit: 120, windowSeconds: 3600, message: 'Çalışma koçu bir saatte en fazla 120 kez çağrılabilir. Biraz sonra tekrar dene.' },
  // Not merkezi's Feynman check: one model call reads a note block by block.
  note_coach: { limit: 40, windowSeconds: 3600, message: 'Notlar bir saatte en fazla 40 kez kontrol ettirilebilir. Biraz sonra tekrar dene.' },
  // A past exam split into its questions: a reading and a model call.
  past_exam: { limit: 30, windowSeconds: 3600, message: 'Bir saatte en fazla 30 sınav sorulara ayrılabilir. Biraz sonra tekrar dene.' },
  // The timer talks after every focus stretch and on every launch; a loop would be hundreds.
  focus_timer: { limit: 240, windowSeconds: 3600, message: 'Focus Timer çok sık bağlandı. Biraz sonra tekrar denenecek.' },
  // MAS: a Gmail radar scan reads up to a few dozen threads and may ask a model once.
  mas_radar: { limit: 30, windowSeconds: 3600, message: 'Gmail radarı bir saatte en fazla 30 kez taranabilir. Biraz sonra tekrar dene.' },
  // MAS: the command box, one model call a question.
  mas_assist: { limit: 60, windowSeconds: 3600, message: 'MAS asistanına bir saatte en fazla 60 soru sorulabilir. Biraz sonra tekrar dene.' },
  // MAS goals: a month cut into four weeks, a milestone's tasks named — one model call each.
  mas_plan: { limit: 60, windowSeconds: 3600, message: 'MAS planlayıcısı bir saatte en fazla 60 kez çalışabilir. Biraz sonra tekrar dene.' },
  // Google Calendar: connecting, "Şimdi eşitle" and its settings; each talks to Google (the 5-minute job is not counted).
  gcal: { limit: 60, windowSeconds: 3600, message: 'Google Takvim bir saatte en fazla 60 kez eşitlenebilir. Biraz sonra tekrar dene.' },
  // Okul radarı: connecting tries a password or a key against the school's site — few, so it is no guessing machine.
  lms_connect: { limit: 20, windowSeconds: 3600, message: 'Okul bağlantısı bir saatte en fazla 20 kez denenebilir. Biraz sonra tekrar dene.' },
  // Okul radarı: a sync reads the matched courses and asks a model once about what is new.
  lms_sync: { limit: 30, windowSeconds: 3600, message: 'Okul radarı bir saatte en fazla 30 kez taranabilir. Biraz sonra tekrar dene.' },
  // An outside AI over MCP (Claude, ChatGPT…): a tool call each. Its own model does the thinking; a few tools
  // (a plan preview's request, a standing rule) still ask Tekrar's, and count in their own buckets too.
  mcp: { limit: 600, windowSeconds: 3600, message: `Dış yapay zekâ bir saatte en fazla 600 kez ${APP_NAME} aracı çağırabilir. Biraz sonra tekrar dene.` },
  // Buttons on the assistant's cards, the canvas quiz and document edits: no model call, but each writes.
  // A person presses a few a minute; a loop would rewrite the same rows thousands of times (security R-16).
  card_actions: { limit: 600, windowSeconds: 3600, message: 'Kartlarda bir saatte en fazla 600 işlem yapılabilir. Biraz sonra tekrar dene.' },
  // Applying a previewed week: cheap, but it rewrites the week's tasks (security R-16).
  weekly_plan_apply: { limit: 60, windowSeconds: 3600, message: 'Haftalık plan bir saatte en fazla 60 kez uygulanabilir.' },
  // Not otomasyonu's worker: a claim, an upload and a finish a job; its pings and logs go elsewhere.
  automation: { limit: 900, windowSeconds: 3600, message: 'Çalıştırıcı çok sık bağlandı. Biraz sonra tekrar denenecek.' },
  // Local Notes sync (tekrar-sync): manifest, file reads/writes, PDF downloads and heartbeat.
  agent_sync: { limit: 600, windowSeconds: 3600, message: 'Yerel eşitleme çok sık bağlandı. Biraz sonra tekrar denenecek.' },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMITS;

/**
 * Counts this call against the student's allowance and refuses it once the
 * window is full. Fails open: if the counter itself cannot be reached, the
 * student is not punished for the server's trouble — the call goes through
 * and the failure is logged.
 */
export async function enforceRateLimit(service: TypedClient, userId: string, bucket: RateLimitBucket): Promise<void> {
  const rule = RATE_LIMITS[bucket];
  const { data, error } = await service.rpc('hit_rate_limit', {
    p_user_id: userId,
    p_bucket: bucket,
    p_limit: rule.limit,
    p_window_seconds: rule.windowSeconds,
  });
  if (error) {
    console.warn(JSON.stringify({ event: 'rate_limit_unavailable', bucket, message: error.message }));
    return;
  }
  if (data === false) throw new HttpError('rate_limited', rule.message);
}
