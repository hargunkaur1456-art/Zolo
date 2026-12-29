export type Kind = 'work' | 'sport' | 'school' | 'other';

export interface Profile {
  id: string;
  name: string | null;
  timezone: string;
  life: string[];
  wake_time: string;
  bed_time: string;
  work_cap_hours: number;
  nudge_level: 'light' | 'standard' | 'full';
  calls_enabled: boolean;
  phone: string | null;
  manager_name: string | null;
  manager_email: string | null;
  allowed_recipients: string[];
  calendar_map: Record<string, Kind>;
  push_token: string | null;
  onboarded: boolean;
  routine: Routine;
  assistant_name: string;
  tone: Tone;
  target_gpa: number | null;
  study_goal_hours: number | null;
  hourly_wage: number | null;
  weekly_budget: number | null;
  full_name: string | null;
  student_id: string | null;
  contacts: Contact[];
  // Briefing Calls (consent is stored with its wording and time)
  briefing_opt_in?: boolean;
  briefing_time?: string;
  briefing_phone?: string | null;
  briefing_phone_verified_at?: string | null;
  briefing_consent_at?: string | null;
}

/** Who teaches a course, so drafted emails greet them by name and fill in "To". */
export interface Contact {
  course: string;
  name: string;
  email: string;
}

/** How the assistant talks: warm (default), straight to the point, or hype. */
export type Tone = 'friendly' | 'direct' | 'hype';

export interface Reminder {
  id: string;
  text: string;
  due_at: string;
  status: 'open' | 'done' | 'dismissed';
}

export interface StudyLog {
  id: string;
  course: string | null;
  minutes: number;
  studied_on: string; // YYYY-MM-DD, local
  source_key: string | null;
}

/** What a weekly time block is for. */
export type SlotType = 'lecture' | 'tutorial' | 'lab' | 'study';

/** A block that repeats every week on the given days (0 = Sunday … 6 = Saturday), times as "HH:MM". */
export interface Slot {
  type?: SlotType;
  course?: string;
  days: number[];
  start: string;
  end: string;
}

export type ScheduleSource = 'upload' | 'google' | 'apple' | 'create';

/** Everything onboarding learns about the student's week. Stored in profiles.routine. */
export interface Routine {
  course_count?: number;
  schedule_source?: ScheduleSource;
  schedule_file?: string;
  courses?: { name: string; slots: Slot[] }[];
  job?: { title: string; apps: string[] };
  sport?: { name: string; slots: Slot[] };
  study?: Slot[];
  /** When pay lands: every week on `weekday`, or every 2 weeks counting from `anchor` (YYYY-MM-DD, a past payday). */
  payday?: { weekday: number; every: 1 | 2; anchor?: string };
  commute_min?: number; // minutes to get to class or work, for "leave by"
  weather?: boolean; // show the weather line on Home (uses the phone's location)
}

export interface EventRow {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  kind: Kind;
  calendar_name: string | null;
  calendar_id?: string;
  source_id?: string;
}

export interface Deadline {
  id: string;
  title: string;
  course: string | null;
  due_at: string;
  kind: string;
  stakes: 'normal' | 'high';
  status: 'open' | 'done';
  weight: number | null; // percent of the course grade
  estimate_hours: number | null;
  submitted: boolean;
  parent_id: string | null; // set for steps of a bigger deadline
  source_key: string | null; // set when it came from a connected calendar
}

export interface Conflict {
  id: string;
  event_a: string;
  event_b: string;
  overlap_start: string;
  overlap_end: string;
  status: 'open' | 'resolved' | 'dismissed';
}

export interface Action {
  id: string;
  kind: 'email';
  conflict_id: string | null;
  payload: { to: string; subject: string; body: string };
  payload_hash: string;
  status: 'pending' | 'approved' | 'sent' | 'dismissed' | 'superseded';
  created_at: string;
}

export interface Activity {
  id: string;
  kind: string;
  title: string;
  detail: string | null;
  created_at: string;
}
