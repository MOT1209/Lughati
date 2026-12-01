-- Admin panel, phase 1.
-- 1. A short, fixed-format failure reason per AI request (model id + error kind + HTTP status), so the
--    admin can see why a request failed. Provider response bodies are never stored.
alter table public.ai_usage_logs
  add column error_detail text check (error_detail is null or char_length(error_detail) <= 300);

-- 2. Routing: the fallback model must differ from the primary model.
update public.ai_task_routing set fallback_model = null
  where fallback_model is not null and fallback_model = primary_model;
alter table public.ai_task_routing
  add constraint ai_task_routing_distinct_models
  check (primary_model is null or fallback_model is null or primary_model <> fallback_model);
