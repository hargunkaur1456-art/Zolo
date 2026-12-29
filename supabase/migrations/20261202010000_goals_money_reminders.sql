-- Personal name and tone for the assistant, study goals, pay estimates and reminders.

-- Name + tone, goals and money live on the profile.
alter table public.profiles
  add column if not exists assistant_name text not null default 'Zolo' check (char_length(assistant_name) between 1 and 20),
  add column if not exists tone text not null default 'friendly' check (tone in ('friendly', 'direct', 'hype')),
  add column if not exists target_gpa numeric(3,2) check (target_gpa is null or (target_gpa >= 0 and target_gpa <= 4.3)),
  add column if not exists study_goal_hours int check (study_goal_hours is null or study_goal_hours between 1 and 60),
  add column if not exists hourly_wage numeric(6,2) check (hourly_wage is null or (hourly_wage >= 0 and hourly_wage <= 500)),
  add column if not exists weekly_budget numeric(8,2) check (weekly_budget is null or (weekly_budget >= 0 and weekly_budget <= 100000));

-- Study time the student actually did (ticked off a planned block, or logged extra).
create table if not exists public.study_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  course text,
  minutes int not null check (minutes between 1 and 600),
  studied_on date not null,
  source_key text,                 -- the planned block it came from, so it can't be counted twice
  created_at timestamptz not null default now(),
  unique (user_id, source_key)
);
create index if not exists study_log_user_day on public.study_log (user_id, studied_on);

alter table public.study_log enable row level security;
create policy "own study read" on public.study_log for select using (auth.uid() = user_id);
create policy "own study insert" on public.study_log for insert with check (auth.uid() = user_id);
create policy "own study delete" on public.study_log for delete using (auth.uid() = user_id);

-- Reminders the student asks for ("remind me to email my prof Friday").
create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  text text not null check (char_length(text) between 1 and 200),
  due_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'done', 'dismissed')),
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists reminders_user_due on public.reminders (user_id, status, due_at);

alter table public.reminders enable row level security;
create policy "own reminders read" on public.reminders for select using (auth.uid() = user_id);
create policy "own reminders insert" on public.reminders for insert with check (auth.uid() = user_id);
create policy "own reminders update" on public.reminders for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own reminders delete" on public.reminders for delete using (auth.uid() = user_id);

grant select, insert, delete on public.study_log to authenticated;
grant select, insert, update, delete on public.reminders to authenticated;
grant all on public.study_log, public.reminders to service_role;

notify pgrst, 'reload schema';
