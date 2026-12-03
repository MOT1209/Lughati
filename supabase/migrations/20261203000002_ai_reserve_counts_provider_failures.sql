-- Quota fix (docs/STABILIZATION_AUDIT.md Q1): requests whose output failed validation ('invalid') or
-- whose provider call failed or timed out ('unavailable' with a model) reached a provider and may
-- have cost tokens, but ai_reserve did not count them, so they could be repeated without limit.
-- They now count. A failure before any model was tried (no route, no usable model: model_id null)
-- stays free. Same rule in supabase/functions/ai-gateway/usageStats.ts countsAgainstQuota.
-- Same signature, grants and lock as 20261104000001; only the counted rows change.

create or replace function public.ai_reserve(p_user uuid, p_feature text, p_daily integer, p_minute integer)
returns table (outcome text, log_id bigint) language plpgsql security definer set search_path = '' as $$
declare
  daily_used integer;
  minute_used integer;
  effective_daily integer;
  new_id bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  select coalesce((select daily_requests from public.ai_user_limits where user_id = p_user), p_daily) into effective_daily;
  select count(*) into daily_used from public.ai_usage_logs
    where user_id = p_user and created_at > now() - interval '24 hours'
      and (status in ('reserved','ok','error') or (status in ('invalid','unavailable') and model_id is not null));
  select count(*) into minute_used from public.ai_usage_logs
    where user_id = p_user and created_at > now() - interval '1 minute'
      and (status in ('reserved','ok','error') or (status in ('invalid','unavailable') and model_id is not null));
  if daily_used >= effective_daily then
    insert into public.ai_usage_logs (user_id, feature, status, error_code) values (p_user, p_feature, 'rate_limited', 'daily');
    return query select 'daily'::text, null::bigint; return;
  end if;
  if minute_used >= p_minute then
    insert into public.ai_usage_logs (user_id, feature, status, error_code) values (p_user, p_feature, 'rate_limited', 'minute');
    return query select 'minute'::text, null::bigint; return;
  end if;
  insert into public.ai_usage_logs (user_id, feature, status) values (p_user, p_feature, 'reserved') returning id into new_id;
  return query select 'ok'::text, new_id;
end $$;
revoke execute on function public.ai_reserve(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.ai_reserve(uuid, text, integer, integer) to service_role;
