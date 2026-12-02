-- Everything about the AI assistant becomes editable from the admin panel (through the ai-gateway,
-- which uses the service role): the providers the models run on, an on/off switch and a temperature
-- per feature, and the global request limits.
--
-- Provider API keys never sit in a table. They live in Supabase Vault (encrypted at rest); a provider
-- row only keeps the Vault secret id and the last 4 characters as a hint. Only the service role can
-- write a key (ai_provider_set_key), read it back (ai_provider_key) or delete it with its provider
-- (ai_provider_delete); app users and anonymous callers can do none of this (supabase/tests/rls.sql).

-- 1. Providers: any OpenAI-compatible chat/completions endpoint (base URL + API key).
create table public.ai_providers (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name text not null check (char_length(name) between 1 and 80),
  base_url text not null check (char_length(base_url) <= 300 and base_url ~ '^https://[^\s/?#]+(/[^\s?#]*)?$'),
  models_url text check (models_url is null or (char_length(models_url) <= 300 and models_url ~ '^https://[^\s/?#]+(/[^\s?#]*)?$')),
  key_secret_id uuid,
  key_hint text check (key_hint is null or char_length(key_hint) <= 4),
  enabled boolean not null default true,
  timeout_ms integer check (timeout_ms is null or timeout_ms between 1000 and 60000),
  notes text check (notes is null or char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger touch_updated_at before update on public.ai_providers
  for each row execute function public.touch_updated_at();
alter table public.ai_providers enable row level security;
revoke all on public.ai_providers from anon, authenticated;

-- Stores (or replaces) a provider's API key in Vault. The key is never returned by any admin action.
create function public.ai_provider_set_key(p_provider text, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_key is null or char_length(p_key) < 8 or char_length(p_key) > 500 or p_key ~ '\s' then
    raise exception 'invalid_key';
  end if;
  select key_secret_id into v_id from public.ai_providers where id = p_provider for update;
  if not found then
    raise exception 'unknown_provider';
  end if;
  if v_id is null then
    v_id := vault.create_secret(p_key, 'ai_provider_key:' || p_provider, 'API key of AI provider ' || p_provider);
  else
    perform vault.update_secret(v_id, p_key);
  end if;
  update public.ai_providers set key_secret_id = v_id, key_hint = right(p_key, 4) where id = p_provider;
end $$;

-- The decrypted key, for the gateway's provider calls only.
create function public.ai_provider_key(p_provider text) returns text
language sql stable security definer set search_path = '' as $$
  select ds.decrypted_secret
  from public.ai_providers p
  join vault.decrypted_secrets ds on ds.id = p.key_secret_id
  where p.id = p_provider;
$$;

-- Deletes a provider together with its Vault secret (the gateway refuses while models still use it).
create function public.ai_provider_delete(p_provider text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select key_secret_id into v_id from public.ai_providers where id = p_provider for update;
  delete from public.ai_providers where id = p_provider;
  if v_id is not null then
    delete from vault.secrets where id = v_id;
  end if;
end $$;

revoke execute on function public.ai_provider_set_key(text, text) from public, anon, authenticated;
revoke execute on function public.ai_provider_key(text) from public, anon, authenticated;
revoke execute on function public.ai_provider_delete(text) from public, anon, authenticated;
grant execute on function public.ai_provider_set_key(text, text) to service_role;
grant execute on function public.ai_provider_key(text) to service_role;
grant execute on function public.ai_provider_delete(text) to service_role;

-- 2. Per-feature switches: a feature that is off answers "turned off by the administrator" without
--    reserving quota or calling any model; the temperature is passed to the provider.
create table public.ai_feature_settings (
  feature text primary key check (feature in ('tutor','speaking','writing','quiz','pronunciation','planner')),
  enabled boolean not null default true,
  temperature numeric(3,2) not null default 0.3 check (temperature between 0 and 1.5),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create trigger touch_updated_at before update on public.ai_feature_settings
  for each row execute function public.touch_updated_at();
alter table public.ai_feature_settings enable row level security;
revoke all on public.ai_feature_settings from anon, authenticated;
insert into public.ai_feature_settings (feature) values ('tutor'),('speaking'),('writing'),('quiz'),('pronunciation'),('planner');

-- 3. Global limits (one row). A null value keeps the function's environment default.
create table public.ai_settings (
  id smallint primary key default 1 check (id = 1),
  daily_request_limit integer check (daily_request_limit is null or daily_request_limit between 1 and 10000),
  minute_limit integer check (minute_limit is null or minute_limit between 1 and 120),
  max_output_tokens integer check (max_output_tokens is null or max_output_tokens between 50 and 4000),
  request_timeout_ms integer check (request_timeout_ms is null or request_timeout_ms between 1000 and 60000),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create trigger touch_updated_at before update on public.ai_settings
  for each row execute function public.touch_updated_at();
alter table public.ai_settings enable row level security;
revoke all on public.ai_settings from anon, authenticated;
insert into public.ai_settings (id) values (1);
