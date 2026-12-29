-- Shift calendar links (iCal / "calendar sync" URLs) from apps like When I Work,
-- Deputy, Sling, 7shifts and Homebase. The backend re-reads them every 15 minutes
-- and mirrors the shifts into events (calendar_id = 'feed:<id>', kind = 'work').
-- The link is private to the student, so only they can read it, and only the
-- backend (which checks the link first) can add, change or remove one.
create table public.shift_feeds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  app text not null,
  url text not null,
  event_count int not null default 0,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (user_id, url)
);

alter table public.shift_feeds enable row level security;
create policy "own feeds read" on public.shift_feeds for select using (auth.uid() = user_id);

grant select on public.shift_feeds to authenticated;
grant all on public.shift_feeds to service_role;
