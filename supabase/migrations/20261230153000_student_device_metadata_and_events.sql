alter table public.student_device_bindings
  add column if not exists approved_device_label text,
  add column if not exists approved_platform text,
  add column if not exists approved_first_seen_at timestamptz,
  add column if not exists approved_last_seen_at timestamptz,
  add column if not exists pending_device_label text,
  add column if not exists pending_platform text;

create table if not exists public.student_device_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_hash text,
  device_label text,
  platform text,
  event_type text not null check (event_type in (
    'first_approved','login_allowed','change_requested','change_rejected','change_approved'
  )),
  created_at timestamptz not null default now()
);

create index if not exists student_device_events_user_created_idx
  on public.student_device_events(user_id, created_at desc);

alter table public.student_device_events enable row level security;
revoke all on public.student_device_events from anon, authenticated;
grant select, insert on public.student_device_events to authenticated;

drop policy if exists "Admins can view student device events" on public.student_device_events;
create policy "Admins can view student device events"
  on public.student_device_events for select to authenticated
  using ((select auth.jwt())->'app_metadata'->>'role' = 'admin');

drop policy if exists "Admins can add student device events" on public.student_device_events;
create policy "Admins can add student device events"
  on public.student_device_events for insert to authenticated
  with check ((select auth.jwt())->'app_metadata'->>'role' = 'admin');
