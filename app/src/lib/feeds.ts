// Shift calendar links ("calendar sync" / iCal links from shift apps).
// The backend checks and reads each link; the app never reads the link back.
import { callFn, supabase } from './supabase';

export type FeedCategory = 'shift' | 'school' | 'team' | 'personal';

/** Apps students connect by calendar link, by type. */
export const APPS: Record<FeedCategory, string[]> = {
  personal: ['Google Calendar', 'Outlook', 'iCloud Calendar'],
  school: ['Brightspace', 'Canvas', 'Moodle', 'Blackboard'],
  team: ['TeamSnap', 'Spond', 'Other team app'],
  shift: ['7shifts', 'When I Work', 'Deputy', 'Sling', 'Connecteam', 'UKG / Kronos', 'Other'],
};

export interface ShiftFeed {
  id: string;
  app: string;
  category: FeedCategory;
  event_count: number;
  last_synced_at: string | null;
  last_error: string | null;
}

export async function listShiftFeeds(): Promise<ShiftFeed[]> {
  const { data, error } = await supabase
    .from('shift_feeds')
    .select('id, app, category, event_count, last_synced_at, last_error')
    .order('created_at');
  if (error) throw new Error(error.message);
  return (data ?? []) as ShiftFeed[];
}

/** Checks the link by reading it, saves it, and imports its shifts. Returns how many upcoming shifts it found. */
export async function addShiftFeed(app: string, url: string, category: FeedCategory = 'shift'): Promise<number> {
  const out = await callFn<{ count: number }>('feeds', { action: 'add', app, url: url.trim(), category });
  return out.count;
}

export async function removeShiftFeed(id: string): Promise<void> {
  await callFn('feeds', { action: 'remove', id });
}

/**
 * How to get the calendar link in each app, from each app's own help center (checked Dec 2026).
 * Menus can change, so the last step always says what the link looks like.
 */
export function linkSteps(app: string): { steps: string[]; note?: string } {
  const paste = 'Copy the link and paste it below.';
  const guides: Record<string, { steps: string[]; note?: string }> = {
    '7shifts': {
      steps: ['On a computer, log in to the 7shifts website.', 'Click Schedules, then Tools.', 'Choose Sync with Apple Calendar (or Google Calendar).', paste],
      note: 'This link is personal to you. Don’t share it with anyone else.',
    },
    'When I Work': {
      steps: ['On a computer, log in to the When I Work website.', 'Open My Schedule.', 'Click Calendar Sync in the top right.', 'Pick My Schedule (just your shifts). ' + paste],
      note: 'The phone app can’t give you this link. Use the website.',
    },
    Deputy: {
      steps: ['In a web browser, log in to Deputy.', 'Open your schedule and find Calendar Sync.', 'Copy the calendar (WebCal) link. Don’t download the .ics file.', 'Paste it below.'],
      note: 'If you don’t see Calendar Sync, your manager has turned it off. Ask them to allow it.',
    },
    Sling: {
      steps: ['In a web browser, log in to Sling.', 'Open the Schedule page.', 'Click the calendar icon.', 'Choose your shifts. ' + paste],
      note: 'Only works if your workplace is on Sling Premium or Business. It covers one month back and one month ahead.',
    },
    Connecteam: {
      steps: ['Open Connecteam and go to the Job Scheduler.', 'Choose to sync your shifts to your personal calendar.', 'Copy the calendar link it gives you.', 'Paste it below.'],
      note: 'Only your own shifts sync. Open shifts you haven’t claimed won’t show up.',
    },
    // Personal calendars: each event's type is guessed from its title (shift, practice, class, or personal).
    'Google Calendar': {
      steps: [
        'On a computer, open calendar.google.com.',
        'Click the gear (⚙︎), then Settings.',
        'On the left, under “Settings for my calendars”, click your calendar.',
        'Scroll to “Integrate calendar” and copy the “Secret address in iCal format”.',
        'Paste it below.',
      ],
      note: 'Keep this link private: anyone with it can see your calendar. School Google accounts sometimes hide it; a personal Gmail calendar always has it.',
    },
    Outlook: {
      steps: [
        'On a computer, open outlook.com (or Outlook on the web) and go to Settings → Calendar → Shared calendars.',
        'Under “Publish a calendar”, pick your calendar and “Can view all details”, then Publish.',
        'Copy the ICS link.',
        'Paste it below.',
      ],
      note: 'Some school Microsoft accounts turn publishing off.',
    },
    'iCloud Calendar': {
      steps: [
        'On your iPhone, open Calendar and tap Calendars.',
        'Tap the ⓘ next to the calendar and turn on “Public Calendar”.',
        'Tap “Share Link”, copy it, and paste it below.',
      ],
      note: 'A public iCloud calendar can be seen by anyone with the link. Turn it off any time to cut Zolo off too.',
    },
    // School systems: due dates become Deadlines, classes go on the calendar.
    Brightspace: {
      steps: ['In a web browser, log in to Brightspace and open Calendar.', 'Open Settings, turn on “Enable Calendar Feeds” and save.', 'Back in Calendar, tap Subscribe and choose “All Calendars and Tasks”.', paste],
      note: 'If you can only get a link per course, connect each course. Due dates only show up if your profs set them in Brightspace.',
    },
    Canvas: {
      steps: ['In a web browser, log in to Canvas and open Calendar.', 'Look for “Calendar Feed” in the sidebar (bottom right).', paste],
      note: 'Due dates only show up if your profs set them in Canvas.',
    },
    Moodle: {
      steps: ['In Moodle, open Calendar.', 'Look for “Export calendar” or “Import or export calendars”.', 'Choose all events and the longest time period, then “Get calendar URL”.', paste],
    },
    Blackboard: {
      steps: ['In Blackboard, open Calendar.', 'Look for Settings, then a “Share” or “Get link” option for your calendar.', paste],
    },
    // Team and club apps: practices and games.
    TeamSnap: {
      steps: ['Open TeamSnap and go to Schedule.', 'Look for “Sync to calendar” or “Export calendar”.', paste],
    },
    Spond: {
      steps: ['Open Spond and go to your profile settings.', 'Look for “Calendar sync” or “Export to calendar”.', paste],
    },
    'UKG / Kronos': {
      steps: ['Open UKG Pro Workforce Management and go to your profile settings.', 'Open Calendar Sync.', 'Choose Other (Copy URL).', paste],
      note: 'Your employer has to allow calendar sync first. If you don’t see it, ask your manager.',
    },
  };
  return (
    guides[app] ?? {
      steps: ['In your shift app, look for Calendar Sync, Subscribe or iCal.', 'Copy the link. It starts with https:// or webcal://.', 'Paste it below.'],
    }
  );
}
