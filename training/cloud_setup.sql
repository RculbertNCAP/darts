-- Darts app: automatic upload, one-time setup for a PERSONAL Supabase project (never a Northbridge one).
-- Run once in the project's SQL editor. The app (web/cloud.js) can then only ADD rows and images:
-- with the public key nobody can read, change or delete anything. Read the data in the dashboard.

create table if not exists public.events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  client_t timestamptz,
  device text not null,
  kind text not null check (kind in ('shot', 'game', 'session')),
  session text,
  n int,
  data jsonb not null,
  constraint events_size check (pg_column_size(data) < 200000)
);
create index if not exists events_session_n on public.events (session, n, created_at desc);

alter table public.events enable row level security;
revoke all on public.events from anon, authenticated;
grant insert on public.events to anon;
drop policy if exists "app can add events" on public.events;
create policy "app can add events" on public.events for insert to anon with check (true);
-- no select/update/delete policy: the public key cannot read or change anything

-- Images (board crops before/after each kept dart), private bucket, jpg only, max 600 KB each
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shots', 'shots', false, 600000, array['image/jpeg'])
on conflict (id) do nothing;
drop policy if exists "app can upload shots" on storage.objects;
create policy "app can upload shots" on storage.objects for insert to anon with check (bucket_id = 'shots');

-- Latest version of every dart (each correction adds a newer row). For the dashboard / training export only.
create or replace view public.latest_shots with (security_invoker = true) as
select distinct on (session, n) session, n, created_at, data
from public.events where kind = 'shot'
order by session, n, created_at desc;
revoke all on public.latest_shots from anon, authenticated;
