-- Performance-only, non-destructive production hardening.
-- Preserve the existing notification access rules while evaluating JWT/UID once per statement.
create index if not exists sna_notifications_created_by_idx
  on public.sna_notifications (created_by);

drop policy if exists "Admins read all notifications" on public.sna_notifications;
drop policy if exists "Students read broadcast or own notifications" on public.sna_notifications;
create policy "Users read permitted notifications"
on public.sna_notifications
for select
to authenticated
using (
  (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
  or target_user_id is null
  or target_user_id = (select auth.uid())
);

drop policy if exists attempts_update_admin_only on public.test_attempts;
create policy attempts_update_admin_only
on public.test_attempts
for update
to authenticated
using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
with check (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin');
