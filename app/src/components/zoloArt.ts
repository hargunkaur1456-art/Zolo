// Zolo's poses. Kept on their own so both the UI kit and the animated mascot can use them.
import type { ImageSource } from 'expo-image';

export const ZOLO = {
  happy: require('../../assets/zolo/happy.png') as ImageSource,
  sleep: require('../../assets/zolo/sleep.png') as ImageSource,
  laptop: require('../../assets/zolo/laptop.png') as ImageSource,
  ready: require('../../assets/zolo/ready.png') as ImageSource,
};

export type ZoloPose = keyof typeof ZOLO;
