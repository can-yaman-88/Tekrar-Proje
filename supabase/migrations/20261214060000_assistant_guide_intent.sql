-- Rehber: the assistant as the app's guide. A conversation opened from the "?"
-- button or the menu's "Rehber" item asks with intent 'guide': the answer
-- reads the app's guide (assistant-chat/guide.ts) and the student's first
-- steps, and changes nothing. The phone app does not read the intent; the
-- web shows such a question with a "Rehber" mark.

alter table public.assistant_messages drop constraint assistant_messages_intent_check;
alter table public.assistant_messages
  add constraint assistant_messages_intent_check check (intent in ('chat', 'feynman', 'guide'));
