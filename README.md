# Zolo AI: every student's AI personal assistant

<img src="zolo-pitch/assets/zolo/happy.png" alt="Zolo, the app's mascot" width="160" align="right">

Zolo is a mobile app for students who juggle classes, a part-time job and a sport. It reads every calendar a student has (Brightspace, shift apps, team apps, Google or Apple Calendar), **spots clashes before they happen**, plans study time around them, and drafts the fix, like a shift-swap message to the manager or an extension email to a prof. A voice agent can also phone the student with a one-minute daily briefing.

**The student stays in control.** Zolo only reads calendars, never changes them, and never sends a message on its own: drafts open in the student's own Mail app.

Built around a real persona: Chloe, a second-year nursing student and competitive swimmer who works 12–16 hours a week. Her team bus leaves at 2 PM on the Friday her shift starts at 4, her placement paperwork is overdue, and her phone gets 167 notifications a day.

## What it does

| Feature | How it works |
|---|---|
| **Connects her apps** | Read-only calendar links (iCalendar feeds) from Brightspace, Canvas, shift apps (7shifts, Sling, Deputy…), team apps and personal calendars, re-synced every 15 minutes |
| **Spots clashes** | A scheduled scan checks every class, shift, practice and study block against each other, then flags deadlines bunched together or due during a shift |
| **Drafts the message** | Shift swaps, extension emails and group check-ins, written by an LLM, then checked by rules for invented reasons, length and missing details |
| **Plans study time** | Finds real free slots before each deadline, breaks big work into steps, builds exam-review and week plans |
| **Deadlines page** | Workload heatmap, course filters, swipe actions, countdowns, grade weights, time estimates, progress |
| **Daily briefing calls** | An outbound voice agent (Retell) gives a ~60-second briefing: what's due, what's clashing, what's important. It can set reminders, mark things done, call back later or stop calls, all through tools that call back into Zolo |
| **Onboarding** | One question per screen; the answers decide which screens appear. [Full map of every screen](zolo-pitch/assets/app/map.jpg) |

## Architecture

```
 Expo app (React Native, TypeScript)
        │  Supabase Auth (email one-time codes)
        ▼
 Supabase ─ Postgres + row-level security on every table
          ─ Edge functions (Deno): ask, scan, feeds, draft, decide, extract-deadlines,
            briefing, briefing-scheduler, voice-tools, voice-webhook, …
          ─ pg_cron: clash scan every 15 min, briefing scheduler every 5 min
        │
        ├── Google Gemini      LLM drafts and answers, validated against Zod schemas
        ├── Calendar feeds     .ics parser for Brightspace, shift and team apps
        ├── Retell             voice agent, created through its REST API
        └── Resend             sign-in email codes
```

```
app/          Expo (React Native) app: screens in src/app, shared UI in src/components, logic in src/lib
supabase/     migrations (schema + RLS), edge functions, shared modules, unit tests, voice-agent setup
zolo-pitch/   the 5-minute pitch deck (HTML slides) and its script
```

## How the AI is kept safe

- **Rules run first, AI second.** Clash detection, free-time finding, deadline options and the briefing itself are plain, tested code, so the core flows work even when the AI is down.
- **Every model reply is validated** against a schema, with retries, timeouts and a fallback model.
- **Drafts are checked by rules before they're shown,** for invented reasons, word limits and missing details, and rewritten once if they fail.
- **Approve before send.** The app can't write drafts (row-level security). Approval is locked to a hash of the exact text the student saw.
- **Calendar text and documents are treated as untrusted data** in every prompt.
- **Voice calls:**
  - They need opt-in consent, saved word for word with a timestamp.
  - They go out only between 9 AM and 9 PM local time.
  - The agent says it's an AI first and confirms it's talking to the student before sharing anything.
  - It never reads out grades, money or health details.
  - "Stop calling" in any wording switches calls off immediately.
  - Tools and webhooks verify Retell's HMAC signature.

## Tests

```bash
# 32 unit tests: clash detection, ranking, time zones, privacy filter, signature check, spoken-time parser
node --experimental-strip-types --test supabase/functions/_shared/briefing_test.mjs supabase/functions/_shared/voice_test.mjs

# app typecheck and lint
cd app && npx tsc --noEmit && npx expo lint
```

The voice agent is also tested with Retell simulations: four personas (a normal student, a busy "call me later" student, the wrong person answering, and "stop calling me"), graded automatically, all tools mocked. See `supabase/voice/sim-tests.mjs`.

## Run it yourself

You need Node 20+, the [Supabase CLI](https://supabase.com/docs/guides/cli), a Supabase project and a Gemini API key. Briefing calls also need a Retell account and phone number.

```bash
# backend
supabase link --project-ref <PROJECT_REF>
supabase db push
cp supabase/.env.example supabase/.env           # fill it in
supabase secrets set --env-file supabase/.env
supabase functions deploy
# then run supabase/cron.sql in the SQL editor (replace the placeholders)

# voice agent (optional)
RETELL_API_KEY=... node supabase/voice/setup-retell.mjs

# app
cd app
cp .env.example .env                               # Supabase URL and anon key
npm install
npx expo start                                     # scan the QR code with Expo Go
```

## Tech

TypeScript · React Native + Expo (Router, Reanimated) · Supabase (Postgres, row-level security, Deno edge functions, pg_cron) · Google Gemini · Retell voice AI · iCalendar parsing · Zod · Node test runner

---

Designed and built by Hargun Kaur.
