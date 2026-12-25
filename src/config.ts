// Centralized product identity & gameplay defaults (shared by Worker & client)

export const APP_CONFIG = {
  name: 'Dice Game',
  shortName: 'Dice Game',
  description: 'A handcrafted Sankranthi tabletop multiplayer dice game played with friends.',
  defaultTheme: 'light',
} as const;

export const DENOMINATIONS = [100, 200, 500, 1000, 2000] as const;
export type Denomination = (typeof DENOMINATIONS)[number];

export const REACTIONS = [
  'laugh',
  'shock',
  'celebrate',
  'disappointed',
  'angry',
  'facepalm',
] as const;
export type ReactionType = (typeof REACTIONS)[number];

export const REACTION_LABELS: Record<ReactionType, string> = {
  laugh: 'Laugh',
  shock: 'Shock',
  celebrate: 'Celebrate',
  disappointed: 'Sigh',
  angry: 'Angry',
  facepalm: 'Facepalm',
};

export interface ColorOption {
  id: string;
  label: string;
  hex: string;
}

export const SHIRT_COLORS: readonly ColorOption[] = [
  { id: 'terracotta', label: 'Terracotta', hex: '#A94B38' },
  { id: 'indigo', label: 'Indigo', hex: '#355370' },
  { id: 'leaf', label: 'Muted Green', hex: '#496A52' },
  { id: 'ochre', label: 'Ochre', hex: '#B88735' },
  { id: 'khadi', label: 'Off-White', hex: '#DDD6C8' },
  { id: 'plum', label: 'Plum', hex: '#684B63' },
  { id: 'slate', label: 'Slate Blue', hex: '#4E6573' },
  { id: 'rust', label: 'Earth Brown', hex: '#7A543E' },
] as const;

export const TROUSER_COLORS: readonly ColorOption[] = [
  { id: 'charcoal', label: 'Charcoal', hex: '#2E3033' },
  { id: 'umber', label: 'Umber', hex: '#4E4137' },
  { id: 'denim', label: 'Slate Denim', hex: '#3B4C5B' },
  { id: 'khaki', label: 'Khaki', hex: '#6D6553' },
  { id: 'olive', label: 'Dark Olive', hex: '#3C4A3F' },
  { id: 'cotton', label: 'Sand Cotton', hex: '#C7BFA9' },
] as const;

export const DEFAULT_APPEARANCE = {
  shirtColor: SHIRT_COLORS[0].hex,
  trouserColor: TROUSER_COLORS[0].hex,
} as const;

export const TABLE_LAYOUTS = ['classic', 'split', 'columns'] as const;
export type TableLayout = (typeof TABLE_LAYOUTS)[number];

export const TABLE_LAYOUT_LABELS: Record<TableLayout, string> = {
  classic: 'Classic',
  split: 'Split',
  columns: 'Columns',
};

export const GAME_CONSTANTS = {
  MAX_PLAYERS: 10,
  MIN_PLAYERS_CONFIG: 2,
  MIN_BET: 100,
  MAX_BET_PER_CELL: 200_000,
  MAX_NOTES_PER_PLAYER_ROUND: 40,
  MAX_FINAL_NOTES_PER_REGION: 64,
  ALLOWED_DURATIONS_MIN: [3, 5, 10, 15, 30] as const,
  ALLOWED_BETTING_SEC: [15, 20, 30] as const,
  ALLOWED_STARTING_COINS: [1000, 2000, 5000, 10000] as const,
  ALLOWED_CREDIT_LIMITS: [0, 1000, 2000, 5000] as const,
  CREDIT_REQUEST_AMOUNTS: [500, 1000, 2000] as const,
  LOCKED_MS: 1200,
  ROLLING_MS: 2800,
  PAYOUT_MS: 4400,
  DICE_COUNT: 6,
  MIN_MATCHES_FOR_PAYOUT: 2,
  CHAT_COOLDOWN_MS: 1000,
  CHAT_MAX_LENGTH: 160,
  CHAT_HISTORY_LIMIT: 100,
  REACTION_COOLDOWN_MS: 1500,
  ROUND_HISTORY_LIMIT: 100,
  HOST_CLAIM_GRACE_MS: 45_000,
  LOBBY_TTL_MS: 2 * 60 * 60 * 1000,
  ENDED_TTL_MS: 30 * 60 * 1000,
  INACTIVE_SEAT_GRACE_MS: 5 * 60 * 1000,
  DEFAULT_CONFIG: {
    roomName: '',
    isPublic: false,
    isLocked: false,
    hasPin: false,
    maxPlayers: 10,
    durationMinutes: 10,
    bettingSeconds: 20,
    startingCoins: 2000,
    creditLimit: 2000,
    tableLayout: 'classic' as TableLayout,
  },
} as const;
