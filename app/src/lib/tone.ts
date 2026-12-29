import type { Tone } from './types';

/** How the student's assistant talks. Used in onboarding and Settings. */
export const TONES = [
  { key: 'friendly', label: 'Friendly', sample: 'Heads up! Your shift clashes with practice Friday. Want me to draft a note?' },
  { key: 'direct', label: 'Straight to the point', sample: 'Shift clashes with practice, Fri 4 PM. Draft ready.' },
  { key: 'hype', label: 'Hype me up', sample: 'You’ve got this! Quick fix needed: Friday’s shift hits practice. I drafted the note 💪' },
] as const satisfies readonly { key: Tone; label: string; sample: string }[];
