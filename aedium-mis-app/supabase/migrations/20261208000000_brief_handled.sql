-- Brief: what each person did with each finding today (snoozed, not useful, draft opened, approved).
-- Keyed by day so a snooze lasts until tomorrow; kept per user so it follows them across devices.
create table mis.brief_handled (
  user_email text not null,
  day date not null,
  finding_id text not null,
  state text not null check (state in ('snoozed', 'dismissed', 'drafted', 'approved')),
  updated_at timestamptz not null default now(),
  primary key (user_email, day, finding_id)
);
alter table mis.brief_handled enable row level security;
create policy "signed-in users read" on mis.brief_handled for select to authenticated using (true);
grant select on mis.brief_handled to authenticated;
grant all on mis.brief_handled to service_role;
