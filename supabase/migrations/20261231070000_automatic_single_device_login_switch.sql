alter table public.student_device_events
  drop constraint if exists student_device_events_event_type_check;

alter table public.student_device_events
  add constraint student_device_events_event_type_check
  check (event_type in (
    'first_approved',
    'login_allowed',
    'change_requested',
    'change_rejected',
    'change_approved',
    'device_switched',
    'concurrent_device_detected'
  ));
