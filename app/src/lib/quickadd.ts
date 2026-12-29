// Turns one typed line into a deadline or a reminder, no AI needed:
//   "Lab report CSCI 2110 Fri 5pm"     -> deadline, Fri 5:00 PM, course CSCI 2110
//   "remind me to pay rent Sunday"     -> reminder, Sun 9:00 AM
//   "Quiz 4 tomorrow"                  -> deadline, tomorrow 11:59 PM

export interface Parsed {
  kind: 'deadline' | 'reminder';
  title: string;
  course: string | null;
  due: Date;
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const WEEKDAY = /\b(next\s+)?(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday|sday)?\b/i;
const MONTH_DAY = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/i;
const SLASH = /\b(\d{1,2})\/(\d{1,2})\b/;
const REL = /\b(today|tonight|tomorrow|tmrw|tmr)\b/i;
const TIME_AMPM = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?![a-z])/i;
const TIME_24 = /\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/;
const NOON = /\b(?:at\s+)?(noon|midnight)\b/i;
const COURSE = /\b([A-Z]{2,4})\s?-?(\d{4})\b/i;

export function parseQuickAdd(input: string, now = new Date()): Parsed | { error: string } {
  let text = input.trim().replace(/\s+/g, ' ');
  if (!text) return { error: 'Type something like “Lab report Fri 5pm”.' };
  const take = (re: RegExp) => {
    const m = text.match(re);
    if (m) text = (text.slice(0, m.index) + ' ' + text.slice((m.index ?? 0) + m[0].length)).replace(/\s+/g, ' ').trim();
    return m;
  };

  const reminder = /^(remind me( to)?|reminder:?|don'?t forget( to)?)\s+/i.exec(text);
  if (reminder) text = text.slice(reminder[0].length);
  const kind: Parsed['kind'] = reminder ? 'reminder' : 'deadline';

  // Time of day
  let hh: number | null = null, mm = 0;
  const ampm = take(TIME_AMPM);
  if (ampm) {
    hh = Number(ampm[1]) % 12 + (/p/i.test(ampm[3]) ? 12 : 0);
    mm = Number(ampm[2] ?? 0);
    if (Number(ampm[1]) > 12 || mm > 59) return { error: 'That time doesn’t look right.' };
  } else {
    const t24 = take(TIME_24);
    if (t24) {
      hh = Number(t24[1]);
      mm = Number(t24[2]);
    } else {
      const nm = take(NOON);
      if (nm) [hh, mm] = /noon/i.test(nm[1]) ? [12, 0] : [23, 59];
    }
  }

  // Day
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let day: Date | null = null;
  let tonight = false;
  const rel = take(REL);
  const wd = rel ? null : take(WEEKDAY);
  const md = rel || wd ? null : take(MONTH_DAY);
  const sl = rel || wd || md ? null : take(SLASH);
  if (rel) {
    const w = rel[1].toLowerCase();
    day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (w.startsWith('t') && w !== 'today' && w !== 'tonight' ? 1 : 0));
    tonight = w === 'tonight';
  } else if (wd) {
    const target = DAYS.indexOf(wd[2].slice(0, 3).toLowerCase());
    let ahead = (target - today.getDay() + 7) % 7;
    if (wd[1] && ahead === 0) ahead = 7; // "next Fri" on a Friday
    day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + ahead);
  } else if (md || sl) {
    const month = md ? MONTHS.indexOf(md[1].slice(0, 3).toLowerCase()) : Number(sl![1]) - 1;
    const date = Number(md ? md[2] : sl![2]);
    if (month < 0 || month > 11 || date < 1 || date > 31) return { error: 'That date doesn’t look right.' };
    day = new Date(today.getFullYear(), month, date);
    if (day.getMonth() !== month) return { error: 'That date doesn’t exist.' };
    if (day < today) day = new Date(today.getFullYear() + 1, month, date); // "Jan 5" in December means next year
  }

  if (!day && hh === null) return { error: 'Add when, like “Fri 5pm” or “tomorrow”.' };
  if (hh === null) [hh, mm] = tonight ? [20, 0] : kind === 'deadline' ? [23, 59] : [9, 0];
  if (!day) day = today;
  let due = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hh, mm);
  // A bare time or weekday that's already passed today means the next one.
  if (due <= now) {
    if (wd && !wd[1]) due = new Date(due.getTime() + 7 * 86_400_000);
    else if (!rel && !md && !sl) due = new Date(due.getTime() + 86_400_000);
    else return { error: 'That time has already passed.' };
  }

  let course: string | null = null;
  if (kind === 'deadline') {
    const c = take(COURSE);
    if (c) course = `${c[1].toUpperCase()} ${c[2]}`;
  }
  const title = text
    .replace(/\b(on|by|at|due|for|before|this|is)\s*$/i, '')
    .replace(/^(due|add|to)\s+/i, '')
    .replace(/[\s,.;:-]+$/g, '')
    .replace(/^[\s,.;:-]+/g, '')
    .trim();
  if (!title) return { error: kind === 'reminder' ? 'What should I remind you about?' : 'What’s due? Add a name, like “Lab report”.' };
  return { kind, title: (title[0].toUpperCase() + title.slice(1)).slice(0, 200), course, due };
}
