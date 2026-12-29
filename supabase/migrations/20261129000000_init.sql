-- Zolo: AI personal assistant for students
-- Schema, row-level security and storage. Run with `supabase db push`.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles: one row per student, created at sign-up
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text,
  timezone text not null default 'America/Halifax',
  life text[] not null default '{}',              -- classes, job, athletics, clinical, ...
  wake_time time not null default '07:00',
  bed_time time not null default '23:00',
  work_cap_hours int not null default 16,
  nudge_level text not null default 'standard' check (nudge_level in ('light', 'standard', 'full')),
  calls_enabled boolean not null default false,
  phone text,                                      -- E.164, e.g. +15065550142
  manager_name text,
  manager_email text,
  allowed_recipients text[] not null default '{}', -- extra addresses Zolo may draft to
  calendar_map jsonb not null default '{}',        -- { "<device calendar id>": "work" | "sport" | "school" | "other" }
  push_token text,
  onboarded boolean not null default false,
  created_at timestamptz not null default now()
);

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Events synced from the phone's calendars
-- ---------------------------------------------------------------------------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  source_id text not null,                 -- device event id + start time (recurrences)
  calendar_id text not null,
  calendar_name text,
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  all_day boolean not null default false,
  kind text not null default 'other' check (kind in ('work', 'sport', 'school', 'other')),
  updated_at timestamptz not null default now(),
  unique (user_id, source_id),
  check (ends_at >= starts_at)
);
create index events_user_time on public.events (user_id, starts_at);

-- ---------------------------------------------------------------------------
-- Course outlines (PDF) and the deadlines pulled from them
-- ---------------------------------------------------------------------------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  storage_path text not null,
  file_name text not null,
  status text not null default 'uploaded' check (status in ('uploaded', 'processed', 'failed')),
  error text,
  created_at timestamptz not null default now()
);

create table public.deadlines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  document_id uuid references public.documents on delete set null,
  title text not null,
  course text,
  due_at timestamptz not null,
  kind text not null default 'assignment' check (kind in ('assignment', 'quiz', 'exam', 'admin', 'other')),
  stakes text not null default 'normal' check (stakes in ('normal', 'high')),
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now()
);
create index deadlines_user_due on public.deadlines (user_id, due_at);

-- ---------------------------------------------------------------------------
-- Clashes found by the scan
-- ---------------------------------------------------------------------------
create table public.conflicts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  event_a uuid not null references public.events on delete cascade,
  event_b uuid not null references public.events on delete cascade,
  overlap_start timestamptz not null,
  overlap_end timestamptz not null,
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  unique (user_id, event_a, event_b)
);

-- ---------------------------------------------------------------------------
-- Actions waiting for approval. Clients can read them but never write them:
-- drafting and deciding go through edge functions, so the payload a student
-- approves is exactly the payload stored (checked by payload_hash).
-- ---------------------------------------------------------------------------
create table public.actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  kind text not null check (kind in ('email')),
  conflict_id uuid references public.conflicts on delete set null,
  deadline_id uuid references public.deadlines on delete set null,
  payload jsonb not null,                  -- { to, subject, body }
  payload_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'sent', 'dismissed', 'superseded')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index actions_user_status on public.actions (user_id, status);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  action_id uuid not null references public.actions on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  payload_hash text not null,
  approved_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Nudges and calls (for caps, quiet hours and "did she ignore it?")
-- ---------------------------------------------------------------------------
create table public.nudges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  key text not null,                       -- e.g. conflict:<id>:new, deadline:<id>:3d
  title text not null,
  body text not null,
  sent_at timestamptz not null default now(),
  opened_at timestamptz,
  unique (user_id, key)
);

create table public.calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  vapi_call_id text,
  reason text not null,
  conflict_id uuid references public.conflicts on delete set null,
  deadline_id uuid references public.deadlines on delete set null,
  status text not null default 'queued',
  outcome text,                            -- sent_plan | remind_later | not_now | no_answer | ...
  remind_after timestamptz,
  summary text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Append-only activity log
-- ---------------------------------------------------------------------------
create table public.activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  kind text not null,                      -- synced | found_clash | drafted | approved | sent | dismissed | called | blocked | extracted | nudged
  title text not null,
  detail text,
  created_at timestamptz not null default now()
);
create index activity_user_time on public.activity (user_id, created_at desc);

create function public.block_activity_changes() returns trigger language plpgsql as $$
begin
  raise exception 'activity is append-only';
end $$;
create trigger activity_append_only before update or delete on public.activity
  for each row execute function public.block_activity_changes();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.events enable row level security;
alter table public.documents enable row level security;
alter table public.deadlines enable row level security;
alter table public.conflicts enable row level security;
alter table public.actions enable row level security;
alter table public.approvals enable row level security;
alter table public.nudges enable row level security;
alter table public.calls enable row level security;
alter table public.activity enable row level security;

-- profiles: read and edit your own row
create policy "own profile read" on public.profiles for select using (auth.uid() = id);
create policy "own profile update" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

-- events: the app syncs them, so students manage their own
create policy "own events read" on public.events for select using (auth.uid() = user_id);
create policy "own events insert" on public.events for insert with check (auth.uid() = user_id);
create policy "own events update" on public.events for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own events delete" on public.events for delete using (auth.uid() = user_id);

-- documents: upload records are created by the app
create policy "own documents read" on public.documents for select using (auth.uid() = user_id);
create policy "own documents insert" on public.documents for insert with check (auth.uid() = user_id);

-- deadlines: students can add, tick off and remove their own
create policy "own deadlines read" on public.deadlines for select using (auth.uid() = user_id);
create policy "own deadlines insert" on public.deadlines for insert with check (auth.uid() = user_id);
create policy "own deadlines update" on public.deadlines for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own deadlines delete" on public.deadlines for delete using (auth.uid() = user_id);

-- conflicts: read, and dismiss
create policy "own conflicts read" on public.conflicts for select using (auth.uid() = user_id);
create policy "own conflicts update" on public.conflicts for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- read-only for students (written by edge functions with the service role)
create policy "own actions read" on public.actions for select using (auth.uid() = user_id);
create policy "own approvals read" on public.approvals for select using (auth.uid() = user_id);
create policy "own nudges read" on public.nudges for select using (auth.uid() = user_id);
create policy "own calls read" on public.calls for select using (auth.uid() = user_id);
create policy "own activity read" on public.activity for select using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Storage: private bucket, one folder per student (<user id>/<file>.pdf)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
  on conflict (id) do nothing;

create policy "own pdf upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own pdf read" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);
