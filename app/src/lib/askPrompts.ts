// What the "Ask Zolo" buttons send to the chat for a reminder or a deadline.
import { router } from 'expo-router';
import { dayLabel, timeLabel } from './format';
import type { Deadline } from './types';

export function reminderPrompt(text: string): string {
  return `Help me get this done: "${text}". If it needs an email or message, write it for me now.`;
}

export interface ReminderHelp {
  label: string;
  icon: 'mail' | 'book' | 'calendar';
  prompt: string;
}

// Someone the reminder involves, so a message would help.
const PERSON = /\b(ask|email|e-mail|message|text|tell|reply|respond|follow up|contact|request|remind (him|her|them)|mom|dad|mum|parents?|coach|prof|professor|instructor|ta|manager|boss|landlord|roommates?|team|group)\b/i;
// Schoolwork Zolo can find time for.
const STUDY = /\b(review|study|studying|revise|quiz|exam|midterm|final|read|reading|chapter|ch\.|notes|practice problems|assignment|essay|lab report|prep|prepare|homework)\b/i;
// Updating something with dates Zolo already has (availability, schedules).
const DATES = /\b(availability|available|schedule|dates|calendar)\b/i;

/**
 * What Zolo can actually do for a reminder, or null when the best it can do is remind you
 * ("Phone away, lights out by 11", "Return library book").
 */
export function reminderHelp(text: string): ReminderHelp | null {
  if (DATES.test(text) && /\b(update|set|enter|send|share|post|fill)\b/i.test(text))
    return { label: 'Get the dates', icon: 'calendar', prompt: `Help me with this: "${text}". List the exact dates and times I need from my calendar, ready to copy in.` };
  if (PERSON.test(text))
    return { label: 'Write the message', icon: 'mail', prompt: reminderPrompt(text) };
  if (STUDY.test(text))
    return { label: 'Find study time', icon: 'book', prompt: `Find me time for this before it's due: "${text}". Show my next free slots and offer to add one to my calendar.` };
  return null;
}

/** Opens the three choices for a deadline (block study time, email for an extension, set a reminder). */
export function deadlinePrompt(d: Deadline): string {
  return `Help me with “${d.title}”${d.course ? ` (${d.course})` : ''}, due ${dayLabel(d.due_at)} at ${timeLabel(d.due_at)}`;
}

/** Opens the chat and sends `prompt` straight away. */
export function askInChat(prompt: string) {
  router.navigate({ pathname: '/(tabs)/zolo', params: { ask: prompt, t: String(Date.now()) } });
}
