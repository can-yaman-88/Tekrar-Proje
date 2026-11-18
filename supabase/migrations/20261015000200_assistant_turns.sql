-- =============================================================================
-- The assistant answers a question the way it was asked.
--
-- A question is an ordinary question or a Feynman explanation to be checked
-- (the "/feynman-kontrol" template). "Başka bir cevap" asks the same question
-- again, so how it was asked has to outlive the request that carried it. An
-- answer carries its question's intent: what it was an answer to.
-- =============================================================================

alter table public.assistant_messages
  add column intent text not null default 'chat';

alter table public.assistant_messages
  add constraint assistant_messages_intent_check check (intent in ('chat', 'feynman'));

comment on column public.assistant_messages.intent is
  'How the question was asked: chat, or feynman (an explanation to check). An answer carries its question''s.';
