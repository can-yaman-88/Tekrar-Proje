-- Security report R-17 (CWE-276): anon and authenticated held TRUNCATE,
-- TRIGGER and REFERENCES on every public table, and the default privileges
-- would hand anon full rights on any table created later. RLS guards rows
-- today, but TRUNCATE ignores RLS, and a future table that forgets RLS
-- would be open to the anon key. Nothing in the app uses these rights.
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;

alter default privileges for role postgres in schema public
  revoke truncate, trigger, references on tables from anon, authenticated;
-- New tables reach anon only when a migration grants it on purpose.
alter default privileges for role postgres in schema public
  revoke all on tables from anon;
