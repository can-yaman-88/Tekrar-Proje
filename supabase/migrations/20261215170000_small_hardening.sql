-- Security report R-22, small items.
--  1. claim_focus_timer_code: re-pairing the same device retired its old link
--     only at that link's first request, so repeated claims with one
--     device_id could pass the five-device limit. The old link now goes at
--     claim time. (Copied from 20261007000000_focus_timer_devices.sql.)
--  2. automation_check_queue: the 50-open-jobs check counted without a lock,
--     so parallel requests could pass it together. It now takes a per-student
--     advisory lock. (Copied from 20261022000000_note_automation.sql.)

create or replace function public.claim_focus_timer_code(
  p_code      text,
  p_source    text,
  p_device_id uuid,
  p_label     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code  public.focus_timer_pairing_codes%rowtype;
  v_token text;
  v_email text;
begin
  -- One claim at a time keeps the counts below honest. Claims are rare.
  perform pg_advisory_xact_lock(hashtextextended('focus_timer_claim', 0));

  delete from public.focus_timer_claim_attempts where created_at < now() - interval '1 day';

  if (select count(*) from public.focus_timer_claim_attempts
       where source_hash = p_source and created_at > now() - interval '15 minutes') >= 10
     or (select count(*) from public.focus_timer_claim_attempts
          where not succeeded and created_at > now() - interval '15 minutes') >= 100 then
    return jsonb_build_object('status', 'rate_limited');
  end if;

  select * into v_code
    from public.focus_timer_pairing_codes
   where code_hash = encode(sha256(convert_to(p_code, 'UTF8')), 'hex')
     and used_at is null
     and expires_at > now();

  insert into public.focus_timer_claim_attempts (source_hash, succeeded) values (p_source, v_code.id is not null);
  if v_code.id is null then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- This device's own older pairing does not count: its first request retires it.
  if (select count(*) from public.focus_timer_links
       where user_id = v_code.user_id
         and revoked_at is null
         and device_id is distinct from p_device_id) >= 5 then
    return jsonb_build_object('status', 'full');
  end if;

  update public.focus_timer_pairing_codes set used_at = now() where id = v_code.id;

  -- R-22: this device's older pairing is retired now, not at its first
  -- request, so one device_id can never hold more than one live link.
  update public.focus_timer_links
     set revoked_at = now()
   where user_id = v_code.user_id
     and device_id = p_device_id
     and revoked_at is null;

  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.focus_timer_links (user_id, token_hash, device_id, label)
  values (
    v_code.user_id,
    encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
    p_device_id,
    nullif(btrim(left(p_label, 60)), '')
  );

  select u.email into v_email from auth.users u where u.id = v_code.user_id;
  return jsonb_build_object('status', 'linked', 'token', v_token, 'account', v_email);
end;
$$;

create or replace function public.automation_check_queue(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  -- R-22: two requests at once must not both slip under the limit.
  perform pg_advisory_xact_lock(hashtextextended('automation-queue:' || p_user::text, 0));
  if (select count(*) from public.automation_jobs
       where user_id = p_user and status in ('queued', 'running')) >= 50 then
    raise exception 'Sırada çok fazla iş var (en fazla 50). Bitmelerini bekle ya da birkaçını iptal et.'
      using errcode = '23514';
  end if;
end;
$$;
