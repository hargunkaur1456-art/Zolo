// Zolo's mood and what it says, from what's going on. A small "state machine":
// the student's situation picks the pose and the line, so the mascot always means something.
import type { ZoloPose } from '@/components/zoloArt';

export interface MoodInput {
  now: Date;
  first: string;
  bed: string; // "23:00"
  wake: string; // "07:00"
  clashes: number;
  drafts: number;
  dueSoon: { title: string; hoursLeft: number }[]; // open deadlines in the next 48 h, soonest first
  studiedHours: number;
  goalHours: number | null;
  tone: 'friendly' | 'direct' | 'hype';
}

export interface Mood {
  pose: ZoloPose;
  line: string;
}

const minutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
};

function quietNow(now: Date, bed: string, wake: string): boolean {
  const m = now.getHours() * 60 + now.getMinutes();
  const b = minutes(bed), w = minutes(wake);
  return b < w ? m >= b && m < w : m >= b || m < w;
}

export function moodFor(i: MoodInput): Mood {
  const hype = i.tone === 'hype', direct = i.tone === 'direct';
  const name = i.first || 'friend';

  if (quietNow(i.now, i.bed, i.wake)) {
    return { pose: 'sleep', line: direct ? 'Quiet hours. I’ll hold everything till morning.' : `Shh… quiet hours, ${name}. I’ll keep watch till morning.` };
  }
  if (i.clashes > 0) {
    const what = i.clashes === 1 ? 'a clash' : `${i.clashes} clashes`;
    return {
      pose: 'laptop',
      line: direct ? `${what[0].toUpperCase() + what.slice(1)} to sort. Tap below.` : hype ? `Found ${what} — we’ve got this! Let’s fix it together.` : `I spotted ${what}. Let’s sort it out together.`,
    };
  }
  if (i.drafts > 0) {
    return { pose: 'laptop', line: direct ? `${i.drafts} draft${i.drafts > 1 ? 's' : ''} ready for your OK.` : `I wrote ${i.drafts > 1 ? 'some drafts' : 'a draft'} for you. Have a look when you can.` };
  }
  const next = i.dueSoon[0];
  if (next) {
    const when = next.hoursLeft < 12 ? 'today' : next.hoursLeft < 30 ? 'tomorrow' : 'in 2 days';
    return {
      pose: 'laptop',
      line: direct ? `${next.title} is due ${when}.` : hype ? `${next.title} is due ${when}. You’re so close, let’s finish strong!` : `Heads up: ${next.title} is due ${when}. Want a plan?`,
    };
  }
  if (i.goalHours && i.studiedHours >= i.goalHours) {
    return { pose: 'ready', line: hype ? `Study goal smashed this week! So proud of you, ${name}! 🎉` : `You hit your study goal this week. Nice work, ${name}.` };
  }
  const h = i.now.getHours();
  const hello = h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
  return {
    pose: 'happy',
    line: direct ? 'All clear. Nothing needs you.' : hype ? `${hello}, ${name}! Everything’s on track. Go enjoy your day!` : `${hello}, ${name}! All clear for now. I’ll shout if anything comes up.`,
  };
}

/** What Zolo says when you tap it. */
export const TAP_LINES = [
  'Hi! I’m keeping an eye on your week.',
  'Tap tap! Still here, still watching your deadlines.',
  'Need a hand? Ask me anything in the Zolo tab.',
  'Fun fact: I never sleep through your shifts.',
  'Boop. You’re doing better than you think.',
];
