-- Prevent student clients from reading answer keys directly.
-- Students receive only safe question fields through a per-test access-checked RPC.

create or replace function public.student_get_test_questions(p_test_id uuid)
returns table (
  id uuid,
  question_text text,
  image_url text,
  options jsonb,
  marks numeric,
  negative_marks numeric,
  "position" integer
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_is_admin boolean := coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false);
begin
  if v_user is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.tests t
    where t.id = p_test_id
      and t.is_published = true
      and (
        v_is_admin
        or (
          t.is_live_test = true
          and exists (
            select 1
            from public.live_test_days d
            where d.test_id = t.id
              and (
                d.live_date = (now() at time zone 'Asia/Kolkata')::date
                or exists (
                  select 1
                  from public.enrollments e
                  where e.user_id = v_user
                    and e.access_type = 'paid'
                    and e.status = 'active'
                    and e.enrolled_at + make_interval(days => e.validity_days) > now()
                )
              )
          )
        )
        or (
          coalesce(t.is_live_test, false) = false
          and exists (
            select 1
            from public.courses c
            where c.id = t.course_id
              and c.is_published = true
              and (
                v_is_admin
                or coalesce(c.price_inr, 0) = 0
                or exists (
                  select 1
                  from public.enrollments e
                  where e.course_id = c.id
                    and e.user_id = v_user
                    and e.status = 'active'
                    and e.enrolled_at + make_interval(days => e.validity_days) > now()
                )
              )
          )
          and (
            t.category_id is null
            or exists (
              select 1
              from public.course_chapters ch
              where ch.id = t.category_id
                and ch.course_id = t.course_id
                and ch.is_published = true
            )
          )
          and (
            t.folder_id is null
            or exists (
              select 1
              from public.test_series_folders f
              where f.id = t.folder_id
                and f.category_id = t.category_id
                and f.is_published = true
            )
          )
        )
      )
  ) then
    raise exception 'Test is not available for this account' using errcode = '42501';
  end if;

  return query
    select q.id, q.question_text, q.image_url, q.options,
           q.marks, q.negative_marks, q."position"
    from public.questions q
    where q.test_id = p_test_id
    order by q."position";
end;
$function$;

revoke all on function public.student_get_test_questions(uuid) from public, anon;
grant execute on function public.student_get_test_questions(uuid) to authenticated;

drop policy if exists questions_read_published_tests on public.questions;
drop policy if exists questions_admin_select_only on public.questions;
create policy questions_admin_select_only
on public.questions
for select
to authenticated
using ((select (auth.jwt() -> 'app_metadata' ->> 'role')) = 'admin');
