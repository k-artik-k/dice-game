// Device-local-time environmental lighting (purely visual — never touches server timers)

export type TimeOfDayBand = 'morning' | 'day' | 'evening' | 'night';

export interface LightingProfile {
  band: TimeOfDayBand;
  label: string;
  ambientColor: number;
  ambientIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  backgroundHex: string;
  skyTopHex: string;
  skyHorizonHex: string;
  fogHex: string;
  sandTint: number;
  incenseEmberIntensity: number;
}

const PROFILES: Record<TimeOfDayBand, LightingProfile> = {
  morning: {
    band: 'morning',
    label: 'Morning',
    ambientColor: 0xfff3de,
    ambientIntensity: 0.72,
    hemiSky: 0xfff1d6,
    hemiGround: 0xc2ab87,
    hemiIntensity: 0.75,
    sunColor: 0xffe0b2,
    sunIntensity: 1.45,
    sunPos: [-6, 9, -4],
    backgroundHex: '#A68964',
    skyTopHex: '#7A99B8',
    skyHorizonHex: '#EAD5B4',
    fogHex: '#DEC7A4',
    sandTint: 0xffe8c8,
    incenseEmberIntensity: 1.3,
  },
  day: {
    band: 'day',
    label: 'Day',
    ambientColor: 0xfffdf8,
    ambientIntensity: 0.85,
    hemiSky: 0xffffff,
    hemiGround: 0xc9b595,
    hemiIntensity: 0.82,
    sunColor: 0xfff6e5,
    sunIntensity: 1.55,
    sunPos: [2.5, 11, -3],
    backgroundHex: '#AC8F68',
    skyTopHex: '#6F98C4',
    skyHorizonHex: '#DFD2BC',
    fogHex: '#D6C5A9',
    sandTint: 0xfff3de,
    incenseEmberIntensity: 1.0,
  },
  evening: {
    band: 'evening',
    label: 'Evening',
    ambientColor: 0xf8dcc0,
    ambientIntensity: 0.65,
    hemiSky: 0xf2b98a,
    hemiGround: 0x8f7254,
    hemiIntensity: 0.68,
    sunColor: 0xffb36b,
    sunIntensity: 1.35,
    sunPos: [7, 6.5, 3],
    backgroundHex: '#8E6F4E',
    skyTopHex: '#514D69',
    skyHorizonHex: '#E0A87A',
    fogHex: '#C79B74',
    sandTint: 0xe8c79d,
    incenseEmberIntensity: 1.9,
  },
  night: {
    band: 'night',
    label: 'Night',
    // Readable soft moonlit + warm table-side fill so board and characters always read cleanly
    ambientColor: 0xc9d1dc,
    ambientIntensity: 0.56,
    hemiSky: 0x8da0b8,
    hemiGround: 0x5c5145,
    hemiIntensity: 0.58,
    sunColor: 0xffe2ba,
    sunIntensity: 0.92,
    sunPos: [1, 10, 1],
    backgroundHex: '#5E554B',
    skyTopHex: '#1D2736',
    skyHorizonHex: '#464A52',
    fogHex: '#4A4641',
    sandTint: 0xb2a594,
    incenseEmberIntensity: 2.5,
  },
};

export function getTimeOfDayBand(date: Date = new Date()): TimeOfDayBand {
  const hour = date.getHours() + date.getMinutes() / 60;
  if (hour >= 5 && hour < 9) return 'morning';
  if (hour >= 9 && hour < 16.5) return 'day';
  if (hour >= 16.5 && hour < 19.5) return 'evening';
  return 'night';
}

export function getLightingProfile(override?: TimeOfDayBand): LightingProfile {
  return PROFILES[override ?? getTimeOfDayBand()];
}
