export type GamePhase = 'LOBBY' | 'BETTING' | 'LOCKED' | 'ROLLING' | 'PAYOUT' | 'ENDED';

export type DieValue = 1 | 2 | 3 | 4 | 5 | 6;

export interface RoomConfig {
  durationMinutes: number;
  bettingSeconds: number;
  startingCoins: number;
  allowDebt: boolean;
}

export interface BetMap {
  [number: number]: number;
}

export interface PlayerState {
  id: string;
  tokenHash: string;
  name: string;
  color: string;
  balance: number;
  connected: boolean;
  left: boolean;
  joinedAt: number;
  disconnectedAt: number | null;
  lastChatAt: number;
  lastBets: BetMap;
  totalWon: number;
  totalLost: number;
  roundsPlayed: number;
  roundsWon: number;
  bestRoundNet: number;
  lastRoundNet: number;
}

export interface PublicPlayer {
  id: string;
  name: string;
  color: string;
  balance: number;
  connected: boolean;
  left: boolean;
  isHost: boolean;
  isReady: boolean;
  currentBetTotal: number;
  lastRoundNet: number;
  roundsWon: number;
  totalWon: number;
  bestRoundNet: number;
}

export interface BetDetail {
  number: DieValue;
  bet: number;
  count: number;
  credit: number;
  net: number;
  won: boolean;
  reason: 'match' | 'single' | 'miss' | 'house_discard';
}

export interface PlayerPayout {
  totalBet: number;
  credited: number;
  net: number;
  details: BetDetail[];
}

export interface DiceCounts {
  1: number;
  2: number;
  3: number;
  4: number;
  5: number;
  6: number;
}

export interface RoundHistoryEntry {
  round: number;
  timestamp: number;
  results: DieValue[];
  counts: DiceCounts;
  allUnique: boolean;
  biggestWin: { playerId: string; playerName: string; net: number } | null;
}

export interface ChatMessage {
  id: string;
  playerId: string | null;
  name: string;
  color: string | null;
  text: string;
  timestamp: number;
  system?: boolean;
}

export interface LeaderboardEntry {
  rank: number;
  id: string;
  name: string;
  color: string;
  balance: number;
  netFromStart: number;
  roundsWon: number;
  totalWon: number;
  bestRoundNet: number;
  connected: boolean;
}

export interface MatchHighlights {
  totalRounds: number;
  houseDiscards: number;
  hotNumber: DieValue | null;
  hotCount: number;
  coldNumber: DieValue | null;
  coldCount: number;
  frequencies: DiceCounts;
  biggestRoundWin: {
    round: number;
    playerName: string;
    net: number;
  } | null;
}

export interface StoredRoom {
  code: string;
  version: number;
  config: RoomConfig;
  hostId: string;
  hostTokenHash: string;
  creatorJoined: boolean;
  phase: GamePhase;
  round: number;
  createdAt: number;
  matchStartedAt: number | null;
  matchEndsAt: number | null;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  rollStartedAt: number | null;
  isFinalRound: boolean;
  emptyRounds: number;
  endReason: 'time' | 'empty' | null;
  players: Record<string, PlayerState>;
  bets: Record<string, BetMap>;
  readyPlayerIds: string[];
  diceResults: DieValue[] | null;
  diceCounts: DiceCounts | null;
  allUnique: boolean;
  lastResults: DieValue[] | null;
  lastCounts: DiceCounts | null;
  payouts: Record<string, PlayerPayout> | null;
  history: RoundHistoryEntry[];
  chat: ChatMessage[];
  expiresAt: number;
}

export interface RoomSnapshot {
  code: string;
  config: RoomConfig;
  hostId: string;
  phase: GamePhase;
  round: number;
  serverNow: number;
  matchStartedAt: number | null;
  matchEndsAt: number | null;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  rollStartedAt: number | null;
  isFinalRound: boolean;
  endReason: 'time' | 'empty' | null;
  players: PublicPlayer[];
  bets: Record<string, BetMap>;
  readyPlayerIds: string[];
  myPlayerId: string;
  myBalance: number;
  myLastBets: BetMap;
  diceResults: DieValue[] | null;
  diceCounts: DiceCounts | null;
  allUnique: boolean;
  payouts: Record<string, PlayerPayout> | null;
  history: RoundHistoryEntry[];
  chat: ChatMessage[];
  leaderboard: LeaderboardEntry[];
  highlights: MatchHighlights;
  hostCanBeClaimedAt: number | null;
  durations: {
    lockedMs: number;
    rollingMs: number;
    payoutMs: number;
  };
}

export interface RoomSummary {
  exists: boolean;
  code: string;
  phase?: GamePhase;
  playerCount?: number;
  maxPlayers?: number;
  config?: RoomConfig;
}

export interface Env {
  GAME_ROOM: DurableObjectNamespace;
  ASSETS: Fetcher;
}

export type ClientMessage =
  | { type: 'auth'; name?: string; sessionToken?: string }
  | { type: 'room:config'; config: Partial<RoomConfig> }
  | { type: 'match:start' }
  | { type: 'match:rematch' }
  | { type: 'host:claim' }
  | { type: 'room:leave' }
  | { type: 'bet:place'; number: number; amount: number }
  | { type: 'bet:remove'; number: number }
  | { type: 'bet:clear' }
  | { type: 'bet:repeat' }
  | { type: 'round:ready'; ready: boolean }
  | { type: 'chat:send'; text: string };

export interface WsAttachment {
  playerId: string;
  tokenHash: string;
}

export const GAME_CONSTANTS = {
  MAX_PLAYERS: 10,
  MIN_BET: 50,
  MAX_BET_PER_CELL: 100_000,
  CHIP_VALUES: [50, 100, 200, 500, 1000] as const,
  ALLOWED_DURATIONS_MIN: [3, 5, 10, 15, 30] as const,
  ALLOWED_BETTING_SEC: [15, 20, 30] as const,
  ALLOWED_STARTING_COINS: [500, 1000, 2000, 5000] as const,
  DEFAULT_CONFIG: {
    durationMinutes: 5,
    bettingSeconds: 20,
    startingCoins: 1000,
    allowDebt: false,
  } as RoomConfig,
  LOCKED_MS: 1200,
  ROLLING_MS: 4200,
  PAYOUT_MS: 4200,
  DICE_COUNT: 6,
  MIN_MATCHES_FOR_PAYOUT: 2,
  CHAT_COOLDOWN_MS: 1000,
  CHAT_MAX_LENGTH: 200,
  CHAT_HISTORY_LIMIT: 100,
  ROUND_HISTORY_LIMIT: 100,
  HOST_CLAIM_GRACE_MS: 45_000,
  LOBBY_TTL_MS: 2 * 60 * 60 * 1000,
  ENDED_TTL_MS: 30 * 60 * 1000,
  INACTIVE_SEAT_GRACE_MS: 5 * 60 * 1000,
  CHIP_COLORS: [
    '#B82925', // lacquer crimson
    '#1E6F8C', // peacock teal
    '#2E7D32', // tulsi emerald
    '#C87D14', // marigold amber
    '#6D3B8E', // royal plum
    '#0E7490', // deep cyan
    '#C2410C', // burnt saffron
    '#BE185D', // lotus rose
    '#3F51B5', // indigo ink
    '#5D4037', // rosewood
  ] as const,
} as const;
