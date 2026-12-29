// A sample calendar for demos, in the same .ics format Brightspace, TeamSnap and shift apps export.
// Dates are always relative to today, so a demo never shows stale or past items.
// Public on purpose (no login): it contains made-up data only.
//
//   GET /functions/v1/demo-calendar?type=school   Brightspace-style courses, due dates, quiz, midterm
//   GET /functions/v1/demo-calendar?type=team     swim team practices and a meet
//   GET /functions/v1/demo-calendar?type=shift    part-time job shifts
//   GET /functions/v1/demo-calendar?type=personal a Google-Calendar-style mix (shift, game, study group, dentist)
//   GET /functions/v1/demo-calendar?type=chloe-shift   persona demo: Chloe Nguyen's Harbour Foods shifts (ShiftPal)
//   GET /functions/v1/demo-calendar?type=chloe-team    persona demo: Tide Swim meets, team bus, dryland, physio (TeamHub)
//   GET /functions/v1/demo-calendar?type=chloe-school  persona demo: nursing due dates and the placement immunization deadline
//   &tz=America/Halifax                            (optional) time zone for the wall-clock times
//
// The chloe-* calendars are dated around this week's Friday (day 0), the day of her meet-weekend crunch,
// so weekdays line up with her weekly classes whatever day the demo runs.

import { zonedTime } from "../_shared/ical.ts";
import { localParts } from "../_shared/time.ts";

type Item = { uid: string; title: string; day: number; start: string; end?: string; location?: string; categories?: string; description?: string };

const SCHOOL: Item[] = [
  // Lectures and labs (timed sessions become classes)
  ...[0, 2, 4, 7, 9, 11].map((d, i) => ({ uid: `lec-2110-${i}`, title: "CSCI 2110 Lecture", day: d, start: "10:00", end: "11:30", location: "CSCI 2110 - Data Structures", categories: "CSCI2110" })),
  ...[1, 3, 8, 10].map((d, i) => ({ uid: `lec-2134-${i}`, title: "CSCI 2134 Lecture", day: d, start: "13:00", end: "14:30", location: "CSCI 2134 - Software Development", categories: "CSCI2134" })),
  ...[1, 8].map((d, i) => ({ uid: `lab-2141-${i}`, title: "CSCI 2141 Lab", day: d, start: "15:30", end: "17:30", location: "CSCI 2141 - Intro to Database Systems", categories: "CSCI2141" })),
  // Due dates (zero-length items, the way Brightspace exports them)
  { uid: "due-a4", title: "Assignment 4 - Due", day: 2, start: "23:59", location: "CSCI 2110 - Data Structures", categories: "CSCI2110", description: "Submit to the Assignments folder in Brightspace." },
  { uid: "due-q3", title: "Quiz 3 - Availability Ends", day: 5, start: "23:59", location: "CSCI 2134 - Software Development", categories: "CSCI2134" },
  { uid: "due-lab6", title: "Lab 6 Report - Due", day: 6, start: "17:00", location: "CSCI 2141 - Intro to Database Systems", categories: "CSCI2141" },
  { uid: "due-proj", title: "Group Project Proposal - Due", day: 9, start: "23:59", location: "CSCI 2134 - Software Development", categories: "CSCI2134" },
  // A timed midterm (becomes both a class event and a high-stakes deadline)
  { uid: "mid-2141", title: "CSCI 2141 Midterm 2", day: 12, start: "18:00", end: "19:30", location: "CSCI 2141 - Intro to Database Systems", categories: "CSCI2141" },
];

const TEAM: Item[] = [
  ...[0, 2, 4, 7, 9, 11].map((d, i) => ({ uid: `prac-${i}`, title: "Swim practice", day: d, start: "17:30", end: "19:30", location: "Dalplex pool" })),
  { uid: "meet-1", title: "AUS Invitational meet (bus leaves 2 PM)", day: 5, start: "14:00", end: "21:00", location: "UNB, Fredericton" },
];

const SHIFT: Item[] = [
  { uid: "sh-1", title: "Front counter", day: 1, start: "16:00", end: "21:00", location: "Campus café" },
  { uid: "sh-2", title: "Front counter", day: 3, start: "17:00", end: "22:00", location: "Campus café" },
  { uid: "sh-3", title: "Opening shift", day: 5, start: "13:00", end: "18:00", location: "Campus café" },
  { uid: "sh-4", title: "Front counter", day: 8, start: "16:00", end: "21:00", location: "Campus café" },
];

const PERSONAL: Item[] = [
  { uid: "p-1", title: "Shift at campus café", day: 2, start: "16:00", end: "20:00", location: "Campus café" },
  { uid: "p-2", title: "Soccer game vs SMU", day: 3, start: "18:00", end: "20:00", location: "Wickwire Field" },
  { uid: "p-3", title: "Study group CSCI 2110", day: 4, start: "15:00", end: "17:00", location: "Killam Library" },
  { uid: "p-4", title: "Dentist appointment", day: 6, start: "09:30", end: "10:30" },
  { uid: "p-5", title: "Dinner with Sam", day: 6, start: "19:00", end: "21:00" },
];

// Chloe Nguyen persona (from her persona document). Day 0 = this week's Friday.
const CHLOE_SHIFT: Item[] = [
  { uid: "hf-1", title: "Harbour Foods shift", day: -4, start: "18:00", end: "22:00", location: "Harbour Foods" },
  { uid: "hf-2", title: "Harbour Foods shift", day: -2, start: "17:00", end: "22:00", location: "Harbour Foods" },
  { uid: "hf-3", title: "Harbour Foods shift", day: 0, start: "16:00", end: "22:00", location: "Harbour Foods", description: "Swap request declined. You are still scheduled." },
  { uid: "hf-4", title: "Harbour Foods shift", day: 1, start: "09:00", end: "15:00", location: "Harbour Foods", description: "Swap request declined. You are still scheduled." },
  { uid: "hf-5", title: "Harbour Foods shift", day: 3, start: "18:00", end: "22:00", location: "Harbour Foods" },
  { uid: "hf-6", title: "Harbour Foods shift", day: 5, start: "17:00", end: "22:00", location: "Harbour Foods" },
  { uid: "hf-7", title: "Harbour Foods shift", day: 8, start: "10:00", end: "16:00", location: "Harbour Foods" },
  { uid: "hf-8", title: "Harbour Foods shift", day: 22, start: "09:00", end: "15:00", location: "Harbour Foods" },
];

const CHLOE_TEAM: Item[] = [
  ...[-4, 3, 10].map((d, i) => ({ uid: `dry-${i}`, title: "Dryland", day: d, start: "16:00", end: "16:45", location: "Aquatic Centre gym" })),
  ...[-1, 6, 13].map((d, i) => ({ uid: `physio-${i}`, title: "Team physio", day: d, start: "16:15", end: "16:45", location: "Aquatic Centre" })),
  { uid: "bus-out", title: "Team bus to Saint John", day: 0, start: "14:00", end: "18:00", location: "Aquatic Centre", description: "Bus leaves 2:00 sharp. Lights out by 10 tonight, warm-up is 6:45 AM Saturday." },
  { uid: "fundy-1", title: "Fundy Invitational, day 1", day: 1, start: "06:45", end: "17:00", location: "Canada Games Aquatic Centre, Saint John", description: "200 free and 400 IM. Warm-up 6:45 AM." },
  { uid: "fundy-2", title: "Fundy Invitational, day 2", day: 2, start: "07:00", end: "15:00", location: "Canada Games Aquatic Centre, Saint John" },
  { uid: "bus-home", title: "Team bus home", day: 2, start: "17:30", end: "21:00", location: "Saint John" },
  { uid: "meet-nov", title: "Swim meet", day: 22, start: "08:00", end: "17:00", location: "Aquatic Centre" },
  { uid: "meet-dec-1", title: "Swim meet, day 1", day: 36, start: "08:00", end: "17:00", location: "Aquatic Centre" },
  { uid: "meet-dec-2", title: "Swim meet, day 2", day: 37, start: "08:00", end: "15:00", location: "Aquatic Centre" },
];

const CHLOE_SCHOOL: Item[] = [
  // NURS 2050 Health Assessment
  { uid: "n2050-reflect", title: "Head-to-toe assessment reflection - Due", day: 3, start: "23:59", location: "NURS 2050 - Health Assessment", categories: "NURS2050" },
  { uid: "nurs2050-check", title: "Health Assessment Practical Exam", day: 11, start: "13:35", end: "15:55", location: "NURS 2050 - Health Assessment", categories: "NURS2050", description: "Graded skills check-off in the nursing skills lab." },
  { uid: "n2050-final", title: "NURS 2050 Final Exam", day: 16, start: "14:00", end: "17:00", location: "NURS 2050 - Health Assessment", categories: "NURS2050" },
  // NURS 2090
  { uid: "n2090-slides", title: "Group presentation slides - Due", day: 4, start: "08:00", location: "NURS 2090", categories: "NURS2090", description: "Patient education presentation. One upload per group." },
  { uid: "n2090-careplan", title: "Care plan assignment - Due", day: 6, start: "23:59", location: "NURS 2090", categories: "NURS2090" },
  { uid: "n2090-journal", title: "Reflective journal 3 - Due", day: 13, start: "23:59", location: "NURS 2090", categories: "NURS2090" },
  // NURS 2100 Pathophysiology
  { uid: "nurs2100-q4", title: "Quiz 4 (ch. 7-8) - Availability Ends", day: 5, start: "23:59", location: "NURS 2100 - Pathophysiology", categories: "NURS2100", description: "Quiz 4 opens Monday. Covers chapters 7 and 8." },
  { uid: "n2100-case", title: "Case study: heart failure - Due", day: 9, start: "23:59", location: "NURS 2100 - Pathophysiology", categories: "NURS2100" },
  { uid: "n2100-final", title: "Pathophysiology Final Exam", day: 18, start: "09:00", end: "12:00", location: "NURS 2100 - Pathophysiology", categories: "NURS2100" },
  // Clinical placement (starts in January)
  { uid: "immunization", title: "Immunization records - Due", day: 7, start: "17:00", location: "Clinical Placement Office", categories: "Clinical placement", description: "SECOND NOTICE: Winter placements can't be confirmed without updated records. Upload to the placement portal." },
  { uid: "cpr-bls", title: "CPR/BLS certificate upload - Due", day: 14, start: "17:00", location: "Clinical Placement Office", categories: "Clinical placement", description: "Upload a current BLS for Healthcare Providers card before winter placement." },
];

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n");

Deno.serve((req) => {
  const url = new URL(req.url);
  const type = url.searchParams.get("type") ?? "school";
  let tz = url.searchParams.get("tz") ?? "America/Halifax";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "America/Halifax";
  }
  const PERSONA: Record<string, [Item[], string]> = {
    "chloe-shift": [CHLOE_SHIFT, "Harbour Foods (ShiftPal)"],
    "chloe-team": [CHLOE_TEAM, "Tide Swim (TeamHub)"],
    "chloe-school": [CHLOE_SCHOOL, "Brightspace (Nursing)"],
  };
  const persona = PERSONA[type];
  const items = persona ? persona[0] : type === "team" ? TEAM : type === "shift" ? SHIFT : type === "personal" ? PERSONAL : SCHOOL;
  const name = persona ? persona[1] : type === "team" ? "Dal Swim Team (demo)" : type === "shift" ? "Campus café shifts (demo)" : type === "personal" ? "My calendar (demo)" : "Brightspace (demo)";
  const today = localParts(new Date(), tz).date;
  let base = new Date(`${today}T12:00:00Z`);
  if (persona) base = new Date(base.getTime() + ((5 - base.getUTCDay() + 7) % 7) * 86_400_000); // this week's Friday

  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Zolo//Demo calendar//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${name}`];
  for (const it of items) {
    const ymd = new Date(base.getTime() + it.day * 86_400_000).toISOString().slice(0, 10);
    const [y, mo, d] = ymd.split("-").map(Number);
    const [sh, sm] = it.start.split(":").map(Number);
    const start = zonedTime(y, mo, d, sh, sm, 0, tz);
    const [eh, em] = (it.end ?? it.start).split(":").map(Number);
    const end = zonedTime(y, mo, d, eh, em, 0, tz);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${it.uid}@demo.zolo`,
      `DTSTAMP:${stamp(new Date())}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(end)}`,
      `SUMMARY:${esc(it.title)}`,
      ...(it.location ? [`LOCATION:${esc(it.location)}`] : []),
      ...(it.categories ? [`CATEGORIES:${esc(it.categories)}`] : []),
      ...(it.description ? [`DESCRIPTION:${esc(it.description)}`] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return new Response(lines.join("\r\n") + "\r\n", {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store" },
  });
});
