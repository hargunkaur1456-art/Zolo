-- Calendar-link connections for more than shifts:
--   shift  = work schedule apps (7shifts, When I Work, Deputy, Sling, Connecteam, UKG)
--   school = learning systems (Brightspace/D2L, Canvas, Moodle, Blackboard): due dates become deadlines
--   team   = sports and club apps (TeamSnap, Spond, ...): practices and games
alter table public.shift_feeds
  add column if not exists category text not null default 'shift' check (category in ('shift', 'school', 'team'));

-- Deadlines that came from a connected calendar, so re-syncing updates them instead of duplicating.
alter table public.deadlines add column if not exists source_key text;
create unique index if not exists deadlines_user_source on public.deadlines (user_id, source_key);

notify pgrst, 'reload schema';
