-- Details that make drafted emails complete: the student's full name and ID,
-- and who teaches each course (so emails greet the professor by name and fill in "To").
alter table public.profiles
  add column if not exists full_name text check (full_name is null or char_length(full_name) <= 80),
  add column if not exists student_id text check (student_id is null or char_length(student_id) <= 30),
  -- [{ "course": "CSCI 2110", "name": "Dr. Patel", "email": "patel@dal.ca" }]
  add column if not exists contacts jsonb not null default '[]';

notify pgrst, 'reload schema';
