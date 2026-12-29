-- Richer deadlines: grade weight, time estimate, submitted, and steps (sub-deadlines).
alter table public.deadlines
  add column if not exists weight numeric(5,2) check (weight is null or (weight >= 0 and weight <= 100)),
  add column if not exists estimate_hours numeric(4,1) check (estimate_hours is null or (estimate_hours > 0 and estimate_hours <= 200)),
  add column if not exists submitted boolean not null default false,
  add column if not exists parent_id uuid references public.deadlines on delete cascade;

create index if not exists deadlines_parent on public.deadlines (parent_id);

notify pgrst, 'reload schema';
