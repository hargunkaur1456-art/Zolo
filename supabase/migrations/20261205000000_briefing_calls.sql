-- Zolo Briefing Calls: consent + verified phone, daily briefings, call history,
-- and due-date change tracking (so a briefing can say "your due date moved").

-- Consent and preferences live on the profile. A call only goes out when all of these are set.
alter table public.profiles
  add column if not exists briefing_opt_in boolean not null default false,
  add column if not exists briefing_time text not null default '09:00',        -- local HH:MM (calls go out 9 am to 9 pm)
  add column if not exists briefing_phone text,                                -- E.164, verified
  add column if not exists briefing_phone_verified_at timestamptz,
  add column if not exists briefing_consent_at timestamptz,
  add column if not exists briefing_consent_text text,                         -- exact wording agreed to
  add column if not exists briefing_opted_out_at timestamptz;

-- One-time SMS codes. Service role only (no client policies).
create table if not exists public.phone_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  phone text not null,
  code_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.phone_verifications enable row level security;
create index if not exists phone_verifications_user on public.phone_verifications (user_id, created_at desc);

-- One row per briefing: the computed data, and where its call is up to.
create table if not exists public.briefings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  local_date date not null,
  kind text not null default 'scheduled' check (kind in ('scheduled', 'on_demand')),
  payload jsonb not null,
  status text not null default 'pending'
    check (status in ('pending', 'calling', 'answered', 'voicemail', 'no_answer', 'busy', 'failed', 'skipped_clear', 'skipped_hours', 'stopped')),
  attempts int not null default 0,
  next_attempt_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists briefings_one_scheduled_per_day on public.briefings (user_id, local_date) where kind = 'scheduled';
create index if not exists briefings_due on public.briefings (status, next_attempt_at);
alter table public.briefings enable row level security;
create policy "own briefings read" on public.briefings for select using (auth.uid() = user_id);

-- Call history: one row per phone call, filled in by the end-of-call webhook.
create table if not exists public.voice_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  briefing_id uuid references public.briefings on delete set null,
  provider text not null default 'retell',
  provider_call_id text unique,
  status text not null default 'queued'
    check (status in ('queued', 'ringing', 'answered', 'voicemail', 'no_answer', 'busy', 'failed')),
  started_at timestamptz,
  ended_at timestamptz,
  duration_s int,
  disconnection_reason text,
  summary text,
  transcript text,
  reached_student boolean,
  items_acknowledged text,
  actions_taken text,
  opt_out boolean,
  callback_requested_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists voice_calls_user on public.voice_calls (user_id, created_at desc);
alter table public.voice_calls enable row level security;
create policy "own voice calls read" on public.voice_calls for select using (auth.uid() = user_id);

grant select on public.briefings, public.voice_calls to authenticated;
grant all on public.briefings, public.voice_calls, public.phone_verifications to service_role;

-- Remember when a due date moves (e.g. the prof changes it in Brightspace).
alter table public.deadlines
  add column if not exists prev_due_at timestamptz,
  add column if not exists due_changed_at timestamptz;

create or replace function public.track_due_change() returns trigger
language plpgsql as $$
begin
  if new.due_at is distinct from old.due_at then
    new.prev_due_at := old.due_at;
    new.due_changed_at := now();
  end if;
  return new;
end $$;

drop trigger if exists deadlines_track_due_change on public.deadlines;
create trigger deadlines_track_due_change before update of due_at on public.deadlines
  for each row execute function public.track_due_change();
