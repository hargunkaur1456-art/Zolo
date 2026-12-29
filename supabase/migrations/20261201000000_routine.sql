-- Weekly routine entered during onboarding: courses and their class times,
-- job, practices and personal study time. The app expands it into events.
alter table public.profiles add column if not exists routine jsonb not null default '{}';
