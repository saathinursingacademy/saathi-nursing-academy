alter table public.tests
  add column if not exists is_deleted boolean not null default false;

create index if not exists tests_visible_course_idx
  on public.tests(course_id, category_id, created_at desc)
  where is_deleted = false;
