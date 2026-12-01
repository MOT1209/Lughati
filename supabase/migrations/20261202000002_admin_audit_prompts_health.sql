-- Admin panel, phase 3.

-- 1. Append-only audit log of administrative changes (written by the ai-gateway with the service role).
create table public.admin_audit_log (
  id bigint generated always as identity primary key,
  admin_id uuid references auth.users(id) on delete set null,
  admin_email text check (admin_email is null or char_length(admin_email) <= 320),
  action text not null check (char_length(action) between 1 and 64),
  target text check (target is null or char_length(target) <= 200),
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);
create index admin_audit_log_time_idx on public.admin_audit_log (created_at desc);
alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from anon, authenticated;

-- 2. Extra instructions an admin appends to a feature's built-in system prompt. The built-in prompt
--    and its output format always come first; deleting the row restores the default.
create table public.ai_prompt_overrides (
  feature text primary key check (feature in ('tutor','speaking','writing','quiz','pronunciation','planner')),
  extra_instructions text not null check (char_length(extra_instructions) between 1 and 2000),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create trigger touch_updated_at before update on public.ai_prompt_overrides
  for each row execute function public.touch_updated_at();
alter table public.ai_prompt_overrides enable row level security;
revoke all on public.ai_prompt_overrides from anon, authenticated;

-- 3. Hourly model availability check: pg_cron calls the ai-gateway, which lists the provider's models
--    (no tokens spent) and marks missing ones 'down'. It needs three Vault secrets, set once by the
--    owner (docs/ADMIN_PANEL.md): project_url, anon_key and health_check_token (the same value as the
--    function secret HEALTH_CHECK_TOKEN). Until they exist the job does nothing.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

create function public.ai_health_ping() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_key text;
  v_token text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'anon_key';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'health_check_token';
  if v_url is null or v_key is null or v_token is null then
    return;
  end if;
  perform net.http_post(
    url := rtrim(v_url, '/') || '/functions/v1/ai-gateway',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key, 'apikey', v_key, 'x-health-token', v_token),
    body := jsonb_build_object('health', 'check')
  );
end $$;
revoke execute on function public.ai_health_ping() from public, anon, authenticated;

select cron.schedule('ai-health-hourly', '17 * * * *', 'select public.ai_health_ping()');
