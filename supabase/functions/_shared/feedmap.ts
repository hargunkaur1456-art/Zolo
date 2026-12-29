// Decides what each item in a connected calendar is: a work shift, a class, a practice,
// or (for school calendars) a deadline. Pure functions, no I/O.

import type { FeedEvent } from "./ical.ts";

export type Category = "shift" | "school" | "team" | "personal";

export type Mapped =
  | { type: "event"; kind: "work" | "school" | "sport" | "other"; title: string }
  | { type: "deadline"; title: string; course: string | null; kind: "assignment" | "quiz" | "exam" | "admin" | "other"; stakes: "normal" | "high"; due: Date };

/** Course codes like "CSCI 2110", "MATH1013", "BIOL 1010A". */
const COURSE = /\b([A-Z]{2,5})[\s-]?(\d{3,4}[A-Z]?)\b/;

/** Words LMS calendars use for things that are due or closing. */
const DUE_WORDS = /\b(due|deadline|submission|submit|closes|closing|ends|end date|availability ends|turn in|hand in)\b/i;
const QUIZ = /\b(quiz|test)\b/i;
const EXAM = /\b(exam|midterm|final)\b/i;
const ADMIN = /\b(drop|withdraw|registration|add\/drop|tuition|fees)\b/i;
/** Paperwork a placement or co-op can't start without (nursing, education, health sciences). */
const CLEARANCE = /\b(immuni[sz]ations?|vaccinations?|immunization records|cpr|bls|first aid|police (record )?check|criminal record|vulnerable sector|mask fit|n95|tb test|clearance)\b/i;

export function courseOf(e: Pick<FeedEvent, "title" | "description" | "location" | "categories">): string | null {
  for (const text of [e.title, e.categories, e.location, e.description]) {
    const m = text?.match(COURSE);
    if (m) return `${m[1]} ${m[2]}`;
  }
  // Brightspace and Canvas often name the course in the location or categories ("Data Structures (CSCI2110)").
  const named = (e.categories || e.location || "").trim();
  return named && named.length <= 60 ? named : null;
}

/** "Assignment 4 - Due" -> "Assignment 4"; "CSCI 2110: Quiz 2 (Availability Ends)" -> "Quiz 2". */
export function cleanTitle(title: string, course: string | null): string {
  let t = title
    .replace(/\s*[-–:|]\s*(due|deadline|availability ends|end date|closes|ends)\b.*$/i, "")
    .replace(/\s*\((due|availability ends|end date|closes)\)\s*$/i, "")
    .replace(/^\s*(due|deadline)\s*[-–:]\s*/i, "");
  if (course) {
    const code = course.replace(/\s+/g, "\\s?");
    t = t.replace(new RegExp(`^\\s*${code}\\s*[-–:|]?\\s*`, "i"), "");
  }
  return t.trim() || title.trim();
}

/** For personal calendars (Google, Outlook, iCloud): guess what an event is from its title. */
export function guessKind(title: string): "work" | "school" | "sport" | "other" {
  const t = title.toLowerCase();
  if (/\b(shift|work|opening|closing|close|open)\b/.test(t)) return "work";
  if (/\b(practice|training|game|match|meet|tournament|scrimmage|rehearsal|club)\b/.test(t)) return "sport";
  if (/\b(lecture|lec|lab|tutorial|tut|seminar|class|recitation)\b/.test(t) || /\b[A-Z]{2,5}\s?\d{3,4}\b/.test(title)) return "school";
  return "other";
}

/** What a calendar item becomes. A timed exam is both: an event (for clash checks) and a deadline (for reminders). */
export function mapFeedEvent(e: FeedEvent, category: Category): Mapped[] {
  if (category === "shift") return [{ type: "event", kind: "work", title: e.title }];
  if (category === "team") return [{ type: "event", kind: "sport", title: e.title }];
  if (category === "personal") return [{ type: "event", kind: guessKind(e.title), title: e.title }];

  // School calendars: due items become deadlines, timed sessions become classes.
  const minutes = (e.end.getTime() - e.start.getTime()) / 60_000;
  const text = `${e.title} ${e.categories ?? ""}`;
  const looksDue = DUE_WORDS.test(text) || (!e.allDay && minutes <= 1);
  if (looksDue || (e.allDay && (QUIZ.test(text) || EXAM.test(text) || /assignment|project|paper|lab report|essay/i.test(text)))) {
    const course = courseOf(e);
    const kind = EXAM.test(text) ? "exam" : QUIZ.test(text) ? "quiz" : ADMIN.test(text) || CLEARANCE.test(text) ? "admin"
      : /assignment|project|paper|report|essay|lab|homework|problem set|reflection|journal|case study|care plan|presentation|slides|portfolio/i.test(text) ? "assignment" : "other";
    // Missing placement paperwork blocks the placement, so it ranks with exams.
    const stakes = kind === "exam" || CLEARANCE.test(text) || /\b(final|midterm|project|worth|weight)\b/i.test(text) ? "high" : "normal";
    // All-day due dates mean "by the end of that day".
    const due = e.allDay ? new Date(e.start.getTime() + 24 * 3_600_000 - 60_000) : e.start;
    return [{ type: "deadline", title: cleanTitle(e.title, course), course, kind, stakes, due }];
  }
  if (EXAM.test(text) && !e.allDay) {
    const course = courseOf(e);
    return [
      { type: "event", kind: "school", title: e.title },
      { type: "deadline", title: cleanTitle(e.title, course), course, kind: "exam", stakes: "high", due: e.start },
    ];
  }
  return [{ type: "event", kind: "school", title: e.title }];
}
