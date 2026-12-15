-- Security report R-16 (CWE-770/799): the worker's ping and log RPCs are
-- callable with the anon key and a worker token, and had no rate limit.
-- A worker now gets at most 300 such calls a minute (sync.py makes about 40
-- at its fastest: a ping and a log flush a second at POLL_SECONDS=1). The
-- counter lives on the worker's own row, which both calls already update,
-- so throttling adds no table and no growing log. Over the limit the call
-- fails with 54000; sync.py treats that like a moment offline and retries.

alter table public.automation_workers
  add column call_window_started_at timestamptz,
  add column call_count integer not null default 0 check (call_count >= 0);

create or replace function public.automation_worker_throttle(p_worker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_calls integer;
begin
  update public.automation_workers
     set call_count = case when call_window_started_at > now() - interval '1 minute' then call_count + 1 else 1 end,
         call_window_started_at = case when call_window_started_at > now() - interval '1 minute'
                                       then call_window_started_at else now() end
   where id = p_worker
  returning call_count into v_calls;
  if v_calls > 300 then
    raise exception 'Çalıştırıcı çok sık bağlandı; biraz sonra yeniden denenecek.' using errcode = '54000';
  end if;
end;
$$;

revoke execute on function public.automation_worker_throttle(uuid) from public, anon, authenticated;
grant execute on function public.automation_worker_throttle(uuid) to service_role;

-- automation_worker_ping: from 20261022000000_note_automation.sql, plus the throttle.
create or replace function public.automation_worker_ping(
  p_token text,
  p_info jsonb default null,
  p_defaults jsonb default null,
  p_host text default null,
  p_startup boolean default false,
  p_instance text default null,
  p_stop boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker   public.automation_workers := public.automation_worker_of(p_token);
  v_instance text := left(nullif(btrim(coalesce(p_instance, '')), ''), 64);
begin
  perform public.automation_worker_throttle(v_worker.id);
  if v_instance is not null then
    if p_startup then
      if v_worker.instance is not null and v_worker.instance <> v_instance
         and v_worker.last_seen_at > now() - interval '20 seconds' then
        raise exception 'Bu çalıştırıcı anahtarı şu anda başka bir sync.py tarafından kullanılıyor. Önce onu kapat (ya da bu makine için sitede yeni bir anahtar al).'
          using errcode = '55006';
      end if;
      update public.automation_jobs
         set status = 'failed',
             error = 'Çalıştırıcı yeniden başladı, iş yarıda kaldı. Tekrar deneyebilirsin.',
             finished_at = now()
       where worker_id = v_worker.id and status = 'running';
    elsif v_worker.instance is distinct from v_instance then
      raise exception 'Bu çalıştırıcı anahtarını artık başka bir sync.py kullanıyor; bu kopya duruyor.'
        using errcode = '55006';
    elsif p_stop then
      update public.automation_workers
         set instance = null, stopped_at = now(), last_seen_at = now()
       where id = v_worker.id;
      return jsonb_build_object('workerId', v_worker.id, 'stopped', true);
    end if;
  end if;

  update public.automation_workers
     set last_seen_at = now(),
         instance = coalesce(v_instance, instance),
         stopped_at = case when v_instance is not null then null else stopped_at end,
         info = case when jsonb_typeof(p_info) = 'object' and pg_column_size(p_info) <= 16384 then p_info else info end,
         defaults = case when jsonb_typeof(p_defaults) = 'object' and pg_column_size(p_defaults) <= 262144
                         then p_defaults else defaults end,
         host = coalesce(left(nullif(btrim(coalesce(p_host, '')), ''), 120), host)
   where id = v_worker.id;
  perform public.automation_reap(v_worker.user_id);

  return jsonb_build_object(
    'workerId', v_worker.id,
    'label', v_worker.label,
    'account', (select u.email from auth.users u where u.id = v_worker.user_id)
  ) || public.automation_worker_state(v_worker.id, v_worker.user_id);
end;
$$;

-- automation_worker_log: from 20261022000000_note_automation.sql, plus the throttle.
create or replace function public.automation_worker_log(p_token text, p_lines jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker public.automation_workers := public.automation_worker_of(p_token);
begin
  perform public.automation_worker_throttle(v_worker.id);
  if jsonb_typeof(p_lines) <> 'array' then
    raise exception 'p_lines must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) > 500 then
    raise exception 'En fazla 500 log satırı birden gönderilebilir.' using errcode = '22023';
  end if;

  update public.automation_workers set last_seen_at = now() where id = v_worker.id;

  with lines as (
    select l.ordinality as n,
           j.id as job_id,
           case when l.value ->> 'source' in ('sync', 'main', 'examiner') then l.value ->> 'source' else 'sync' end as source,
           case when l.value ->> 'level' in ('info', 'ok', 'warn', 'error', 'fix', 'step', 'header', 'sub')
                then l.value ->> 'level' else 'info' end as level,
           left(coalesce(l.value ->> 'message', ''), 4000) as message,
           least(coalesce(public.automation_timestamp(l.value ->> 'at'), now()), now() + interval '1 minute') as at,
           l.value as raw
      from jsonb_array_elements(p_lines) with ordinality l
      left join public.automation_jobs j
        on j.id = public.automation_uuid(l.value ->> 'job') and j.user_id = v_worker.user_id
  ),
  -- Runs to completion whether or not the update below reads it.
  inserted as (
    insert into public.automation_logs (user_id, job_id, worker_id, source, level, message, at)
    select v_worker.user_id, job_id, v_worker.id, source, level, message, at
      from lines
     order by n
  ),
  steps as (
    select distinct on (job_id)
           job_id,
           jsonb_build_object(
             'step', case when jsonb_typeof(raw -> 'step') = 'number' then (raw ->> 'step')::numeric::integer end,
             'total', case when jsonb_typeof(raw -> 'total') = 'number' then (raw ->> 'total')::numeric::integer end,
             'label', left(regexp_replace(message, '^\[\d+/\d+\]\s*', ''), 300),
             'at', at
           ) as progress
      from lines
     where level = 'step' and job_id is not null
     order by job_id, n desc
  )
  update public.automation_jobs j
     set progress = s.progress
    from steps s
   where j.id = s.job_id and j.status = 'running';

  return public.automation_worker_state(v_worker.id, v_worker.user_id);
end;
$$;
