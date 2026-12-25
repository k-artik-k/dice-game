import {
  DEFAULT_APPEARANCE,
  DENOMINATIONS,
  GAME_CONSTANTS,
  REACTIONS,
  SHIRT_COLORS,
  TABLE_LAYOUTS,
  TROUSER_COLORS,
  type Denomination,
  type ReactionType,
  type TableLayout,
} from './config.ts';
import type {
  BetDetail,
  BetMap,
  DiceCounts,
  DieValue,
  DisclosedNote,
  LeaderboardEntry,
  MatchHighlights,
  PlayerAppearance,
  PlayerPayout,
  PlayerState,
  PublicPlayer,
  RoomConfig,
  StoredRoundHistoryEntry,
  WagerNote,
} from './types.ts';

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_REGEX = /^[A-Z2-9]{6}$/;

const ADJECTIVES = [
  'Quiet', 'Swift', 'Bold', 'Bright', 'Clever', 'Steady', 'Warm', 'Merry',
  'Silent', 'Early', 'Warmth', 'Sunny', 'Calm', 'Noble', 'Keen', 'Brave',
];

const NOUNS = [
  'Raju', 'Sita', 'Kiran', 'Ravi', 'Meena', 'Anil', 'Devi', 'Babu',
  'Lakshmi', 'Gopal', 'Vani', 'Mohan', 'Rani', 'Surya', 'Chitra', 'Arjun',
];

const SHIRT_HEX_SET = new Set(SHIRT_COLORS.map(c => c.hex.toUpperCase()));
const TROUSER_HEX_SET = new Set(TROUSER_COLORS.map(c => c.hex.toUpperCase()));
const DENOM_SET = new Set<number>(DENOMINATIONS);
const REACTION_SET = new Set<string>(REACTIONS);

function randomInt(maxExclusive: number): number {
  if (maxExclusive <= 0 || maxExclusive > 256) {
    throw new Error(`Invalid randomInt range: ${maxExclusive}`);
  }
  const limit = 256 - (256 % maxExclusive);
  const buf = new Uint8Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) {
      return buf[0] % maxExclusive;
    }
  }
}

/** Deterministic PRNG (Mulberry32) for shared final note layout across all clients. */
export function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CODE_CHARS[randomInt(ROOM_CODE_CHARS.length)];
  }
  return code;
}

export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return ROOM_CODE_REGEX.test(cleaned) ? cleaned : null;
}

export function generateRandomName(): string {
  const adj = ADJECTIVES[randomInt(ADJECTIVES.length)];
  const noun = NOUNS[randomInt(NOUNS.length)];
  const num = 10 + randomInt(90);
  return `${adj}${noun}${num}`;
}

export function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  return cleaned.length >= 1 ? cleaned : null;
}

export function sanitizeRoomName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
}

export function sanitizeChatText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, GAME_CONSTANTS.CHAT_MAX_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

export function sanitizeAppearance(
  raw: Partial<PlayerAppearance> | undefined | null,
  fallback: PlayerAppearance = DEFAULT_APPEARANCE
): PlayerAppearance {
  const shirt =
    typeof raw?.shirtColor === 'string' && SHIRT_HEX_SET.has(raw.shirtColor.trim().toUpperCase())
      ? raw.shirtColor.trim().toUpperCase()
      : fallback.shirtColor;
  const trouser =
    typeof raw?.trouserColor === 'string' && TROUSER_HEX_SET.has(raw.trouserColor.trim().toUpperCase())
      ? raw.trouserColor.trim().toUpperCase()
      : fallback.trouserColor;
  return { shirtColor: shirt, trouserColor: trouser };
}

export function pickDefaultAppearance(seedIndex: number): PlayerAppearance {
  return {
    shirtColor: SHIRT_COLORS[Math.abs(seedIndex) % SHIRT_COLORS.length].hex,
    trouserColor: TROUSER_COLORS[Math.abs(seedIndex) % TROUSER_COLORS.length].hex,
  };
}

export function isValidReaction(raw: unknown): raw is ReactionType {
  return typeof raw === 'string' && REACTION_SET.has(raw);
}

export function sanitizePin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return null;
  return /^[A-Za-z0-9]{4,8}$/.test(cleaned) ? cleaned : null;
}

export function sanitizeConfig(
  input: Partial<RoomConfig> | undefined | null,
  base: RoomConfig = GAME_CONSTANTS.DEFAULT_CONFIG
): RoomConfig {
  const roomName = typeof input?.roomName === 'string' ? sanitizeRoomName(input.roomName) : base.roomName;
  const isPublic = typeof input?.isPublic === 'boolean' ? input.isPublic : base.isPublic;
  const isLocked = typeof input?.isLocked === 'boolean' ? input.isLocked : base.isLocked;
  const hasPin = typeof input?.hasPin === 'boolean' ? input.hasPin : base.hasPin;

  const maxPlayersRaw = Number(input?.maxPlayers);
  const maxPlayers =
    Number.isInteger(maxPlayersRaw) &&
    maxPlayersRaw >= GAME_CONSTANTS.MIN_PLAYERS_CONFIG &&
    maxPlayersRaw <= GAME_CONSTANTS.MAX_PLAYERS
      ? maxPlayersRaw
      : base.maxPlayers;

  const durationRaw = Number(input?.durationMinutes);
  const durationMinutes = (GAME_CONSTANTS.ALLOWED_DURATIONS_MIN as readonly number[]).includes(durationRaw)
    ? durationRaw
    : base.durationMinutes;

  const bettingRaw = Number(input?.bettingSeconds);
  const bettingSeconds = (GAME_CONSTANTS.ALLOWED_BETTING_SEC as readonly number[]).includes(bettingRaw)
    ? bettingRaw
    : base.bettingSeconds;

  const coinsRaw = Number(input?.startingCoins);
  const startingCoins = (GAME_CONSTANTS.ALLOWED_STARTING_COINS as readonly number[]).includes(coinsRaw)
    ? coinsRaw
    : base.startingCoins;

  const creditRaw = Number(input?.creditLimit);
  const creditLimit = (GAME_CONSTANTS.ALLOWED_CREDIT_LIMITS as readonly number[]).includes(creditRaw)
    ? creditRaw
    : base.creditLimit;

  const layoutRaw = typeof input?.tableLayout === 'string' ? input.tableLayout : '';
  const tableLayout: TableLayout = (TABLE_LAYOUTS as readonly string[]).includes(layoutRaw)
    ? (layoutRaw as TableLayout)
    : base.tableLayout;

  return {
    roomName,
    isPublic,
    isLocked,
    hasPin,
    maxPlayers,
    durationMinutes,
    bettingSeconds,
    startingCoins,
    creditLimit,
    tableLayout,
  };
}

export function isValidDieNumber(raw: unknown): raw is DieValue {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 6;
}

export function isValidDenomination(raw: unknown): raw is Denomination {
  return typeof raw === 'number' && Number.isInteger(raw) && DENOM_SET.has(raw);
}

export function isValidCreditAmount(raw: unknown): raw is number {
  return (
    typeof raw === 'number' &&
    Number.isInteger(raw) &&
    (GAME_CONSTANTS.CREDIT_REQUEST_AMOUNTS as readonly number[]).includes(raw)
  );
}

export function generateRoundSeed(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Provably fair dice derivation from committed server seed using SHA-256 bytes (rejection sampled). */
export async function rollDiceFromSeed(seedHex: string): Promise<DieValue[]> {
  const results: DieValue[] = [];
  let counter = 0;
  while (results.length < GAME_CONSTANTS.DICE_COUNT) {
    const hashBytes = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${seedHex}:${counter}`))
    );
    counter += 1;
    for (const b of hashBytes) {
      if (b < 252) {
        results.push(((b % 6) + 1) as DieValue);
        if (results.length === GAME_CONSTANTS.DICE_COUNT) break;
      }
    }
  }
  return results;
}

export function rollDice(): DieValue[] {
  const results: DieValue[] = [];
  for (let i = 0; i < GAME_CONSTANTS.DICE_COUNT; i++) {
    results.push((randomInt(6) + 1) as DieValue);
  }
  return results;
}

export function countDice(results: DieValue[]): DiceCounts {
  const counts: DiceCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const die of results) {
    counts[die] = (counts[die] || 0) + 1;
  }
  return counts;
}

export function isAllUnique(results: DieValue[]): boolean {
  return results.length === GAME_CONSTANTS.DICE_COUNT && new Set(results).size === GAME_CONSTANTS.DICE_COUNT;
}

export function sumBets(betMap: BetMap | undefined): number {
  if (!betMap) return 0;
  let total = 0;
  for (const amt of Object.values(betMap)) {
    if (Number.isFinite(amt) && amt > 0) total += amt;
  }
  return total;
}

export function pickNextSeatIndex(players: Record<string, PlayerState>, maxPlayers: number): number {
  const used = new Set(Object.values(players).filter(p => !p.left).map(p => p.seatIndex));
  for (let i = 0; i < Math.max(maxPlayers, GAME_CONSTANTS.MAX_PLAYERS); i++) {
    if (!used.has(i)) return i;
  }
  return Object.keys(players).length;
}

export function createWagerNote(
  number: DieValue,
  denomination: Denomination,
  existingOnCellCount: number,
  seed?: string
): WagerNote {
  const rng = seed ? createSeededRng(seed) : Math.random;
  return {
    id: crypto.randomUUID(),
    number,
    denomination,
    offsetX: Number(((rng() - 0.5) * 0.44).toFixed(4)),
    offsetZ: Number(((rng() - 0.5) * 0.36).toFixed(4)),
    rotation: Number(((rng() - 0.5) * 0.58).toFixed(4)),
    layer: existingOnCellCount,
  };
}

/** Deterministic mixed pile across all players per region for final disclosure. */
export function buildDisclosedMixedNotes(
  archive: Array<{ number: DieValue; denomination: Denomination }>,
  disclosureSeed: string
): Record<number, DisclosedNote[]> {
  const grouped: Record<number, Array<{ number: DieValue; denomination: Denomination }>> = {
    1: [], 2: [], 3: [], 4: [], 5: [], 6: [],
  };
  for (const item of archive) {
    if (isValidDieNumber(item.number) && isValidDenomination(item.denomination)) {
      grouped[item.number].push(item);
    }
  }

  const out: Record<number, DisclosedNote[]> = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  for (let num = 1; num <= 6; num++) {
    const rng = createSeededRng(`${disclosureSeed}:region:${num}`);
    const list = [...grouped[num]];
    // Fisher-Yates deterministic shuffle so no player ownership order leaks
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    const capped = list.slice(0, GAME_CONSTANTS.MAX_FINAL_NOTES_PER_REGION);
    out[num] = capped.map((item, idx) => ({
      id: `final-${num}-${idx}`,
      number: item.number,
      denomination: item.denomination,
      offsetX: Number(((rng() - 0.5) * 0.5).toFixed(4)),
      offsetZ: Number(((rng() - 0.5) * 0.4).toFixed(4)),
      rotation: Number(((rng() - 0.5) * 0.72).toFixed(4)),
      layer: idx,
    }));
  }
  return out;
}

/** Atomic debt-repayment math used during authoritative round settlement. */
export function applyCreditRepayment(
  previousBalance: number,
  outstandingDebt: number,
  incomingEarnings: number
): {
  repayment: number;
  remainingEarnings: number;
  newDebt: number;
  newBalance: number;
} {
  const safeDebt = Math.max(0, outstandingDebt);
  const safeEarnings = Math.max(0, incomingEarnings);
  const repayment = Math.min(safeEarnings, safeDebt);
  const remainingEarnings = safeEarnings - repayment;
  const newDebt = safeDebt - repayment;
  const newBalance = previousBalance + remainingEarnings;
  return { repayment, remainingEarnings, newDebt, newBalance };
}

export function calculateRoundPayouts(
  bets: Record<string, BetMap>,
  players: Record<string, PlayerState>,
  results: DieValue[]
): {
  counts: DiceCounts;
  allUnique: boolean;
  payouts: Record<string, PlayerPayout>;
  biggestWin: { playerId: string; playerName: string; net: number } | null;
} {
  const counts = countDice(results);
  const allUnique = isAllUnique(results);
  const payouts: Record<string, PlayerPayout> = {};
  let biggestWin: { playerId: string; playerName: string; net: number } | null = null;

  for (const [playerId, playerBets] of Object.entries(bets)) {
    const player = players[playerId];
    if (!player) continue;

    let totalBet = 0;
    let incomingEarnings = 0;
    const details: BetDetail[] = [];

    const sortedEntries = Object.entries(playerBets)
      .map(([k, v]) => [Number(k), v] as const)
      .filter(([num, amt]) => isValidDieNumber(num) && amt > 0)
      .sort((a, b) => a[0] - b[0]);

    for (const [num, bet] of sortedEntries) {
      const dieNum = num as DieValue;
      const count = counts[dieNum] || 0;
      totalBet += bet;

      if (allUnique) {
        details.push({
          number: dieNum,
          bet,
          count,
          incomingEarnings: 0,
          net: -bet,
          won: false,
          reason: 'house_discard',
        });
      } else if (count >= GAME_CONSTANTS.MIN_MATCHES_FOR_PAYOUT) {
        const earn = bet * count;
        incomingEarnings += earn;
        details.push({
          number: dieNum,
          bet,
          count,
          incomingEarnings: earn,
          net: earn - bet,
          won: true,
          reason: 'match',
        });
      } else {
        details.push({
          number: dieNum,
          bet,
          count,
          incomingEarnings: 0,
          net: -bet,
          won: false,
          reason: count === 1 ? 'single' : 'miss',
        });
      }
    }

    if (details.length === 0) continue;

    const preview = applyCreditRepayment(player.balance, player.debt, incomingEarnings);
    const net = incomingEarnings - totalBet;

    payouts[playerId] = {
      totalBet,
      incomingEarnings,
      debtRepaid: preview.repayment,
      creditedToBalance: preview.remainingEarnings,
      debtAfter: preview.newDebt,
      balanceAfter: preview.newBalance,
      net,
      details,
    };

    if (net > 0 && (!biggestWin || net > biggestWin.net)) {
      biggestWin = { playerId, playerName: player.name, net };
    }
  }

  return { counts, allUnique, payouts, biggestWin };
}

export function buildLeaderboard(
  players: Record<string, PlayerState>,
  startingCoins: number
): LeaderboardEntry[] {
  const sorted = Object.values(players).sort((a, b) => {
    const netA = a.balance - a.debt;
    const netB = b.balance - b.debt;
    if (netB !== netA) return netB - netA;
    if (b.totalEarnings !== a.totalEarnings) return b.totalEarnings - a.totalEarnings;
    if (b.roundsWon !== a.roundsWon) return b.roundsWon - a.roundsWon;
    return a.joinedAt - b.joinedAt;
  });

  const entries: LeaderboardEntry[] = sorted.map((p, idx) => ({
    rank: idx + 1,
    id: p.id,
    name: p.name,
    appearance: p.appearance,
    connected: p.connected,
    finalBalance: p.balance,
    totalWagered: p.totalWagered,
    totalEarnings: p.totalEarnings,
    totalCreditReceived: p.totalCreditReceived,
    totalDebtRepaid: p.totalDebtRepaid,
    remainingDebt: p.debt,
    netResult: p.balance - p.debt - startingCoins,
    roundsWon: p.roundsWon,
    bestRoundNet: p.bestRoundNet,
  }));

  for (let i = 1; i < entries.length; i++) {
    if (entries[i].netResult === entries[i - 1].netResult) {
      entries[i].rank = entries[i - 1].rank;
    }
  }
  return entries;
}

/** Public projection with NO financial values exposed. */
export function toPublicPlayers(
  players: Record<string, PlayerState>,
  hostId: string,
  readyPlayerIds: string[]
): PublicPlayer[] {
  const readySet = new Set(readyPlayerIds);
  return Object.values(players)
    .sort((a, b) => a.seatIndex - b.seatIndex || a.joinedAt - b.joinedAt)
    .map(p => ({
      id: p.id,
      name: p.name,
      seatIndex: p.seatIndex,
      appearance: p.appearance,
      connected: p.connected,
      left: p.left,
      isHost: p.id === hostId,
      isReady: readySet.has(p.id),
    }));
}

export function buildMatchHighlights(history: StoredRoundHistoryEntry[]): MatchHighlights {
  const frequencies: DiceCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  let houseDiscards = 0;
  let biggestRoundWin: MatchHighlights['biggestRoundWin'] = null;

  for (const entry of history) {
    if (entry.allUnique) houseDiscards++;
    for (const die of entry.results) {
      frequencies[die]++;
    }
    if (entry.biggestWin && (!biggestRoundWin || entry.biggestWin.net > biggestRoundWin.net)) {
      biggestRoundWin = {
        round: entry.round,
        playerName: entry.biggestWin.playerName,
        net: entry.biggestWin.net,
      };
    }
  }

  let hotNumber: DieValue | null = null;
  let hotCount = 0;
  let coldNumber: DieValue | null = null;
  let coldCount = Infinity;

  if (history.length > 0) {
    for (let n = 1; n <= 6; n++) {
      const die = n as DieValue;
      const count = frequencies[die];
      if (count > hotCount) {
        hotCount = count;
        hotNumber = die;
      }
      if (count < coldCount) {
        coldCount = count;
        coldNumber = die;
      }
    }
  } else {
    coldCount = 0;
  }

  return {
    totalRounds: history.length,
    houseDiscards,
    hotNumber,
    hotCount,
    coldNumber,
    coldCount: coldCount === Infinity ? 0 : coldCount,
    frequencies,
    biggestRoundWin,
  };
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}
