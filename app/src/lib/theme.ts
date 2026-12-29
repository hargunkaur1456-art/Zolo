// Zolo's palette, from the app designs.
export const C = {
  bg: '#FFFFFF',
  paper: '#FBFAFD',
  ink: '#15142B',
  muted: '#4A5060',
  dim: '#7A7F8C',
  line: '#ECEDF1',
  teal: '#0B7F77',      // text, icons, chips (passes contrast on white)
  tealBtn: '#0F9C92',   // big buttons
  tealSoft: '#D9F1EC',
  red: '#D93F45',
  highlight: '#FBEFA6',
  pink: ['#FFE5EC', '#D63A5A'],
  blue: ['#E4EEFF', '#2F63D6'],
  mint: ['#DDF4EE', '#0B7F77'],
  peach: ['#FFEBDD', '#C55A1A'],
  lav: ['#EFE8FF', '#7A55D6'],
  amber: ['#FFF3D6', '#9A6A00'],
} as const;

export const F = {
  medium: 'PlusJakartaSans_500Medium',
  semi: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  heavy: 'PlusJakartaSans_800ExtraBold',
};

export const KIND_TINT = {
  work: C.peach,
  sport: C.blue,
  school: C.mint,
  other: C.lav,
} as const;

export const KIND_LABEL = { work: 'Work', sport: 'Sport', school: 'School', other: 'Other' } as const;
