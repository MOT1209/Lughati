-- Whiteboards: one JSON document per board (strokes, see src/features/whiteboard/model.ts),
-- owned by auth.users (cascade delete) and visible only to its owner through RLS.
-- lesson_id deliberately has no foreign key: a board may point at a lesson of a catalog version
-- this database does not (yet) have, and that must never make the sync fail.

create table public.whiteboards (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (char_length(id) between 1 and 64),
  title text not null default '' check (char_length(title) <= 80),
  lesson_id text check (lesson_id is null or char_length(lesson_id) <= 64),
  doc jsonb not null check (jsonb_typeof(doc) = 'object' and pg_column_size(doc) <= 524288),
  doc_version smallint not null default 1 check (doc_version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index whiteboards_user_updated_idx on public.whiteboards (user_id, updated_at desc);
create index whiteboards_user_lesson_idx on public.whiteboards (user_id, lesson_id) where lesson_id is not null;

create trigger touch_updated_at before update on public.whiteboards
for each row execute function public.touch_updated_at();

alter table public.whiteboards enable row level security;
create policy "owner select" on public.whiteboards for select to authenticated using (user_id = (select auth.uid()));
create policy "owner insert" on public.whiteboards for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner update" on public.whiteboards for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner delete" on public.whiteboards for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.whiteboards from anon;
