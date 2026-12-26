import type { Denomination, ReactionType, TableLayout } from './config.ts';

export type GamePhase = 'LOBBY' | 'BETTING' | 'LOCKED' | 'ROLLING' | 'PAYOUT' | 'ENDED';

export type DieValue = 1 | 2 | 3 | 4 | 5 | 6;

export interface PlayerAppearance {
  shirtColor: string;
  trouserColor: string;
}

export interface RoomConfig {
  roomName: string;
  isPublic: boolean;
  isLocked: boolean;
  hasPin: boolean;
  maxPlayers: number;
  durationMinutes: number;
  bettingSeconds: number;
  startingCoins: number;
  creditLimit: number;
  tableLayout: TableLayout;
}

export interface BetMap {
  [number: number]: number;
}

export interface WagerNote {
  id: string;
  number: DieValue;
  denomination: Denomination;
  offsetX: number;
  offsetZ: number;
  rotation: number;
  layer: number;
}

/** Public physical note shown on the table (zero owner/playerId/balance info leaked). */
export interface DisclosedNote {
  id: string;
  number: DieValue;
  denomination: Denomination;
  offsetX: number;
  offsetZ: number;
  rotation: number;
  layer: number;
}

export interface PlayerState {
  id: string;
  tokenHash: string;
  name: string;
  seatIndex: number;
  appearance: PlayerAppearance;
  balance: number;
  debt: number;
  totalCreditReceived: number;
  totalDebtRepaid: number;
  totalWagered: number;
  totalEarnings: number;
  processedCreditIds: string[];
  connected: boolean;
  left: boolean;
  joinedAt: number;
  disconnectedAt: number | null;
  lastChatAt: number;
  lastReactionAt: number;
  lastRoundNotes: Array<{ number: DieValue; denomination: Denomination }>;
  roundsPlayed: number;
  roundsWon: number;
  bestRoundNet: number;
}

/** Safe public projection — contains ZERO financial fields during active matches. */
export interface PublicPlayer {
  id: string;
  name: string;
  seatIndex: number;
  appearance: PlayerAppearance;
  connected: boolean;
  left: boolean;
  isHost: boolean;
  isReady: boolean;
}

export interface BetDetail {
  number: DieValue;
  bet: number;
  count: number;
  incomingEarnings: number;
  net: number;
  won: boolean;
  reason: 'match' | 'single' | 'miss' | 'house_discard';
}

export interface PlayerPayout {
  totalBet: number;
  incomingEarnings: number;
  debtRepaid: number;
  creditedToBalance: number;
  debtAfter: number;
  balanceAfter: number;
  net: number;
  details: BetDetail[];
}

/** Private financial state delivered ONLY to its owning player socket. */
export interface PrivateFinance {
  balance: number;
  debt: number;
  creditReceived: number;
  creditRepaid: number;
  creditLimit: number;
  totalWagered: number;
  totalEarnings: number;
  bets: BetMap;
  notes: WagerNote[];
  lastRoundNotes: Array<{ number: DieValue; denomination: Denomination }>;
  lastPayout: PlayerPayout | null;
}

export interface DiceCounts {
  1: number;
  2: number;
  3: number;
  4: number;
  5: number;
  6: number;
}

/** Public round history entry — omits private win amounts/identities during active play. */
export interface PublicRoundHistoryEntry {
  round: number;
  timestamp: number;
  results: DieValue[];
  counts: DiceCounts;
  allUnique: boolean;
  commitHash: string | null;
  revealedSeed: string | null;
}

export interface StoredRoundHistoryEntry extends PublicRoundHistoryEntry {
  biggestWin: { playerId: string; playerName: string; net: number } | null;
}

export interface ChatMessage {
  id: string;
  playerId: string | null;
  name: string;
  text: string;
  timestamp: number;
  system?: boolean;
}

export interface ReactionEvent {
  id: string;
  playerId: string;
  name: string;
  reaction: ReactionType;
  timestamp: number;
}

export interface LeaderboardEntry {
  rank: number;
  id: string;
  name: string;
  appearance: PlayerAppearance;
  connected: boolean;
  finalBalance: number;
  totalWagered: number;
  totalEarnings: number;
  totalCreditReceived: number;
  totalDebtRepaid: number;
  remainingDebt: number;
  netResult: number;
  roundsWon: number;
  bestRoundNet: number;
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

export interface FinalDisclosure {
  leaderboard: LeaderboardEntry[];
  highlights: MatchHighlights;
  mixedNotesByRegion: Record<number, DisclosedNote[]>;
}

export interface StoredRoom {
  code: string;
  version: number;
  config: RoomConfig;
  pinHash: string | null;
  kickedTokenHashes: string[];
  hostId: string;
  hostTokenHash: string;
  creatorJoined: boolean;
  phase: GamePhase;
  round: number;
  currentRoundSeed: string | null;
  currentRoundCommit: string | null;
  revealedRoundSeed: string | null;
  settledRounds: number[];
  createdAt: number;
  matchStartedAt: number | null;
  matchEndsAt: number | null;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  rollStartedAt: number | null;
  isFinalRound: boolean;
  emptyRounds: number;
  endReason: 'time' | 'empty' | null;
  rematchVoteIds: string[];
  rematchEndsAt: number | null;
  players: Record<string, PlayerState>;
  bets: Record<string, BetMap>;
  notes: Record<string, WagerNote[]>;
  matchNotesArchive: Array<{ number: DieValue; denomination: Denomination }>;
  readyPlayerIds: string[];
  diceResults: DieValue[] | null;
  diceCounts: DiceCounts | null;
  allUnique: boolean;
  lastResults: DieValue[] | null;
  lastCounts: DiceCounts | null;
  payouts: Record<string, PlayerPayout> | null;
  history: StoredRoundHistoryEntry[];
  chat: ChatMessage[];
  disclosureSeed: string;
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
  isSpectator: boolean;
  spectatorCount: number;
  voiceStates: Array<{ playerId: string; active: boolean; muted: boolean }>;
  lookStates: Array<{ playerId: string; yaw: number; pitch: number }>;
  rematchVoteIds: string[];
  rematchEndsAt: number | null;
  players: PublicPlayer[];
  readyPlayerIds: string[];
  myPlayerId: string;
  myFinance: PrivateFinance;
  /** Live physical notes on the table (no owner identity, no balance/debt exposed). */
  tableNotes: DisclosedNote[];
  roundCommitHash: string | null;
  revealedRoundSeed: string | null;
  diceResults: DieValue[] | null;
  diceCounts: DiceCounts | null;
  allUnique: boolean;
  history: PublicRoundHistoryEntry[];
  chat: ChatMessage[];
  hostCanBeClaimedAt: number | null;
  finalDisclosure: FinalDisclosure | null;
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

export interface PublicRoomListing {
  code: string;
  roomName: string;
  phase: GamePhase;
  playerCount: number;
  maxPlayers: number;
  durationMinutes: number;
  startingCoins: number;
  tableLayout: TableLayout;
  isLocked: boolean;
  hasPin: boolean;
  createdAt: number;
}

export interface Env {
  GAME_ROOM: DurableObjectNamespace;
  ROOM_DIRECTORY: DurableObjectNamespace;
  ASSETS: Fetcher;
}

export type ClientMessage =
  | {
      type: 'auth';
      name?: string;
      sessionToken?: string;
      pin?: string;
      spectate?: boolean;
      appearance?: Partial<PlayerAppearance>;
    }
  | { type: 'appearance:update'; appearance: Partial<PlayerAppearance> }
  | { type: 'seat:pick'; seatIndex: number }
  | { type: 'room:config'; config: Partial<RoomConfig> & { pin?: string } }
  | { type: 'room:rotate-code' }
  | { type: 'player:kick'; playerId: string }
  | { type: 'match:start' }
  | { type: 'match:rematch' }
  | { type: 'rematch:vote'; ready: boolean }
  | { type: 'host:claim' }
  | { type: 'room:leave' }
  | { type: 'bet:place'; number: number; denomination: number }
  | { type: 'bet:undo' }
  | { type: 'bet:remove'; number: number }
  | { type: 'bet:clear' }
  | { type: 'bet:repeat' }
  | { type: 'credit:request'; amount: number; requestId: string }
  | { type: 'round:ready'; ready: boolean }
  | { type: 'reaction:send'; reaction: ReactionType }
  | { type: 'chat:send'; text: string }
  | { type: 'voice:state'; active: boolean; muted: boolean }
  | { type: 'look:update'; yaw: number; pitch: number }
  | {
      type: 'rtc:signal';
      toPlayerId: string;
      signal: { sdp?: { type: string; sdp: string }; candidate?: Record<string, unknown> | null };
    };

export interface WsAttachment {
  playerId: string;
  tokenHash: string;
  isSpectator?: boolean;
  voiceActive?: boolean;
  voiceMuted?: boolean;
  lookYaw?: number;
  lookPitch?: number;
}
