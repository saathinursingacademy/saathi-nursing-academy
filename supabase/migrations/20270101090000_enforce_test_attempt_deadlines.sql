-- Enforce test attempt ownership and server-side test deadlines.
-- Student answer writes stop at the server-calculated deadline. Late auto-submit
-- grades only answers already persisted before the deadline.

create or replace function public.student_submit_test_attempt(p_attempt_id uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user uuid := auth.uid();
  v_is_admin boolean := coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false);
  v_attempt public.test_attempts%rowtype;
  v_test public.tests%rowtype;
  v_effective_answers jsonb;
  v_deadline timestamptz;
  q record;
  v_match_count integer;
  v_selected integer;
  v_correct integer := 0;
  v_wrong integer := 0;
  v_unanswered integer := 0;
  v_score numeric := 0;
  v_total numeric := 0;
  v_negative numeric;
  v_rows integer := 0;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_answers, '[]'::jsonb)) <> 'array' then raise exception 'Answers must be an array'; end if;

  select * into v_attempt from public.test_attempts where id = p_attempt_id for update;
  if not found or v_attempt.user_id <> v_user then raise exception 'Attempt not found' using errcode = '42501'; end if;
  if v_attempt.status <> 'in_progress' then raise exception 'Attempt already submitted'; end if;

  select t.* into v_test
  from public.tests t
  where t.id = v_attempt.test_id and t.is_published = true and coalesce(t.is_deleted,false) = false
    and (
      (
        t.is_live_test = true
        and exists (
          select 1 from public.live_test_days d
          where d.test_id = t.id
            and (
              d.live_date = (now() at time zone 'Asia/Kolkata')::date
              or v_is_admin
              or exists (
                select 1 from public.enrollments e
                where e.user_id = v_user and e.access_type = 'paid'
                  and e.status = 'active'
                  and e.enrolled_at + make_interval(days => e.validity_days) > now()
              )
            )
        )
      )
      or (
        coalesce(t.is_live_test,false) = false
        and exists (
          select 1 from public.courses c
          where c.id = t.course_id and c.is_published = true
            and (
              v_is_admin or coalesce(c.price_inr,0) = 0
              or exists (
                select 1 from public.enrollments e
                where e.course_id = c.id and e.user_id = v_user
                  and e.status = 'active'
                  and e.enrolled_at + make_interval(days => e.validity_days) > now()
              )
            )
        )
        and (
          t.category_id is null
          or exists (select 1 from public.course_chapters ch where ch.id = t.category_id and ch.course_id = t.course_id and ch.is_published = true)
        )
        and (
          t.folder_id is null
          or exists (select 1 from public.test_series_folders f where f.id = t.folder_id and f.category_id = t.category_id and f.is_published = true)
        )
      )
    );
  if not found then raise exception 'Test is not available for this account' using errcode = '42501'; end if;

  v_deadline := v_attempt.started_at
    + make_interval(secs => greatest(1, coalesce(v_test.duration_seconds, v_test.duration_minutes * 60, 1800)));

  if now() <= v_deadline then
    v_effective_answers := coalesce(p_answers, '[]'::jsonb);
  else
    -- Ignore any client-supplied answers arriving after the deadline.
    select coalesce(jsonb_agg(jsonb_build_object(
      'question_id', aa.question_id,
      'selected_option', aa.selected_option
    )), '[]'::jsonb)
    into v_effective_answers
    from public.attempt_answers aa
    where aa.attempt_id = p_attempt_id;
  end if;

  if exists (
    select 1 from jsonb_array_elements(v_effective_answers) a
    where not (a ? 'question_id' and a ? 'selected_option')
       or not exists (select 1 from public.questions qx where qx.id = (a->>'question_id')::uuid and qx.test_id = v_attempt.test_id)
  ) then raise exception 'Invalid question answer payload'; end if;

  for q in
    select id, correct_option, marks, negative_marks, options
    from public.questions where test_id = v_attempt.test_id order by position
  loop
    v_total := v_total + coalesce(q.marks, 1);
    select count(*) into v_match_count
    from jsonb_array_elements(v_effective_answers) a
    where a->>'question_id' = q.id::text;

    if v_match_count > 1 then raise exception 'Duplicate answer for a question'; end if;
    if v_match_count = 0 then
      v_unanswered := v_unanswered + 1;
    else
      select (a->>'selected_option')::integer into v_selected
      from jsonb_array_elements(v_effective_answers) a where a->>'question_id' = q.id::text;

      if v_selected < 0 or v_selected >= jsonb_array_length(q.options) then raise exception 'Selected option is out of range'; end if;
      if v_selected = q.correct_option then
        v_correct := v_correct + 1;
        v_score := v_score + coalesce(q.marks, v_test.positive_marks, 1);
      else
        v_wrong := v_wrong + 1;
        v_negative := case when coalesce(q.negative_marks, 0) > 0 then q.negative_marks when coalesce(v_test.negative_marks, 0) > 0 then v_test.negative_marks else 1::numeric / 3 end;
        v_score := v_score - v_negative;
      end if;

      insert into public.attempt_answers (attempt_id, question_id, selected_option, is_correct, marks_awarded)
      values (p_attempt_id, q.id, v_selected, (v_selected = q.correct_option), case when v_selected = q.correct_option then coalesce(q.marks, v_test.positive_marks, 1) else -v_negative end)
      on conflict (attempt_id, question_id) do update
      set selected_option = excluded.selected_option, is_correct = excluded.is_correct, marks_awarded = excluded.marks_awarded, answered_at = now();
      v_rows := v_rows + 1;
    end if;
  end loop;

  update public.test_attempts
  set submitted_at = now(), score = v_score, correct_count = v_correct, incorrect_count = v_wrong,
      unanswered_count = v_unanswered, status = 'submitted'
  where id = p_attempt_id;

  return jsonb_build_object('correct',v_correct,'wrong',v_wrong,'unanswered',v_unanswered,'score',v_score,'total',v_total,'attempted',v_rows,'auto_submitted_after_deadline',now() > v_deadline);
end;
$function$;

-- Students must not be able to alter their own attempt status, start time or score.
drop policy if exists attempts_update_own_or_admin on public.test_attempts;
drop policy if exists attempts_update_admin_only on public.test_attempts;
create policy attempts_update_admin_only on public.test_attempts
for update to authenticated
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- Prevent answer edits after the server-side deadline.
drop policy if exists answers_insert_attempt_owner on public.attempt_answers;
create policy answers_insert_attempt_owner on public.attempt_answers
for insert to authenticated
with check (
  exists (
    select 1
    from public.test_attempts a
    join public.tests t on t.id = a.test_id
    where a.id = attempt_answers.attempt_id
      and a.user_id = (select auth.uid())
      and a.status = 'in_progress'
      and now() <= a.started_at + make_interval(secs => greatest(1, coalesce(t.duration_seconds, t.duration_minutes * 60, 1800)))
      and exists (select 1 from public.questions q where q.id = attempt_answers.question_id and q.test_id = a.test_id)
  )
);

drop policy if exists answers_update_attempt_owner on public.attempt_answers;
create policy answers_update_attempt_owner on public.attempt_answers
for update to authenticated
using (
  exists (
    select 1
    from public.test_attempts a
    join public.tests t on t.id = a.test_id
    where a.id = attempt_answers.attempt_id
      and a.user_id = (select auth.uid())
      and a.status = 'in_progress'
      and now() <= a.started_at + make_interval(secs => greatest(1, coalesce(t.duration_seconds, t.duration_minutes * 60, 1800)))
  )
)
with check (
  exists (
    select 1
    from public.test_attempts a
    join public.tests t on t.id = a.test_id
    where a.id = attempt_answers.attempt_id
      and a.user_id = (select auth.uid())
      and a.status = 'in_progress'
      and now() <= a.started_at + make_interval(secs => greatest(1, coalesce(t.duration_seconds, t.duration_minutes * 60, 1800)))
      and exists (select 1 from public.questions q where q.id = attempt_answers.question_id and q.test_id = a.test_id)
  )
);
