import {
  GAME_CONSTANTS,
  type BetDetail,
  type BetMap,
  type DiceCounts,
  type DieValue,
  type LeaderboardEntry,
  type MatchHighlights,
  type PlayerPayout,
  type PlayerState,
  type PublicPlayer,
  type RoomConfig,
  type RoundHistoryEntry,
} from './types.ts';

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_REGEX = /^[A-Z2-9]{6}$/;

const ADJECTIVES = [
  'Lucky', 'Golden', 'Swift', 'Bold', 'Royal', 'Bright', 'Clever', 'Cosmic',
  'Mighty', 'Merry', 'Silent', 'Silver', 'Crimson', 'Jade', 'Saffron', 'Sunny',
  'Fierce', 'Noble', 'Storm', 'Velvet',
];

const NOUNS = [
  'Tiger', 'Lotus', 'Falcon', 'Dragon', 'Panda', 'Peacock', 'Hawk', 'Lion',
  'Fox', 'Spark', 'Comet', 'Star', 'Flame', 'Viper', 'Rider', 'Crown',
  'Dice', 'Mango', 'Kite', 'Phoenix',
];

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

export function sanitizeName(raw: unknown, fallback?: string): string {
  if (typeof raw !== 'string') {
    return fallback || generateRandomName();
  }
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  return cleaned || fallback || generateRandomName();
}

export function sanitizeChatText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, GAME_CONSTANTS.CHAT_MAX_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

export function sanitizeConfig(
  input: Partial<RoomConfig> | undefined | null,
  base: RoomConfig = GAME_CONSTANTS.DEFAULT_CONFIG
): RoomConfig {
  const durationRaw = Number(input?.durationMinutes);
  const bettingRaw = Number(input?.bettingSeconds);
  const coinsRaw = Number(input?.startingCoins);

  const durationMinutes = (GAME_CONSTANTS.ALLOWED_DURATIONS_MIN as readonly number[]).includes(durationRaw)
    ? durationRaw
    : base.durationMinutes;

  const bettingSeconds = (GAME_CONSTANTS.ALLOWED_BETTING_SEC as readonly number[]).includes(bettingRaw)
    ? bettingRaw
    : base.bettingSeconds;

  const startingCoins = (GAME_CONSTANTS.ALLOWED_STARTING_COINS as readonly number[]).includes(coinsRaw)
    ? coinsRaw
    : base.startingCoins;

  const allowDebt = typeof input?.allowDebt === 'boolean' ? input.allowDebt : base.allowDebt;

  return { durationMinutes, bettingSeconds, startingCoins, allowDebt };
}

export function isValidDieNumber(raw: unknown): raw is DieValue {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 6;
}

export function isValidBetAmount(raw: unknown): raw is number {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return false;
  if (raw < GAME_CONSTANTS.MIN_BET || raw > GAME_CONSTANTS.MAX_BET_PER_CELL) return false;
  return raw % GAME_CONSTANTS.MIN_BET === 0;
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

export function pickAvailableColor(players: Record<string, PlayerState>): string {
  const used = new Set(Object.values(players).filter(p => !p.left).map(p => p.color));
  for (const color of GAME_CONSTANTS.CHIP_COLORS) {
    if (!used.has(color)) return color;
  }
  return GAME_CONSTANTS.CHIP_COLORS[Object.keys(players).length % GAME_CONSTANTS.CHIP_COLORS.length];
}

export function sumBets(betMap: BetMap | undefined): number {
  if (!betMap) return 0;
  let total = 0;
  for (const amt of Object.values(betMap)) {
    if (Number.isFinite(amt) && amt > 0) total += amt;
  }
  return total;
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
    let credited = 0;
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
          credit: 0,
          net: -bet,
          won: false,
          reason: 'house_discard',
        });
      } else if (count >= GAME_CONSTANTS.MIN_MATCHES_FOR_PAYOUT) {
        const credit = bet * count;
        credited += credit;
        details.push({
          number: dieNum,
          bet,
          count,
          credit,
          net: credit - bet,
          won: true,
          reason: 'match',
        });
      } else {
        details.push({
          number: dieNum,
          bet,
          count,
          credit: 0,
          net: -bet,
          won: false,
          reason: count === 1 ? 'single' : 'miss',
        });
      }
    }

    if (details.length === 0) continue;

    const net = credited - totalBet;
    payouts[playerId] = { totalBet, credited, net, details };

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
    if (b.balance !== a.balance) return b.balance - a.balance;
    if (b.totalWon !== a.totalWon) return b.totalWon - a.totalWon;
    if (b.roundsWon !== a.roundsWon) return b.roundsWon - a.roundsWon;
    return a.joinedAt - b.joinedAt;
  });

  return sorted.map((p, idx) => {
    let rank = idx + 1;
    if (idx > 0 && p.balance === sorted[idx - 1].balance) {
      rank = idx; // simple tie check below uses previous rank properly
    }
    return {
      rank,
      id: p.id,
      name: p.name,
      color: p.color,
      balance: p.balance,
      netFromStart: p.balance - startingCoins,
      roundsWon: p.roundsWon,
      totalWon: p.totalWon,
      bestRoundNet: p.bestRoundNet,
      connected: p.connected,
    };
  }).map((entry, idx, arr) => {
    if (idx > 0 && entry.balance === arr[idx - 1].balance) {
      entry.rank = arr[idx - 1].rank;
    }
    return entry;
  });
}

export function toPublicPlayers(
  players: Record<string, PlayerState>,
  bets: Record<string, BetMap>,
  hostId: string,
  readyPlayerIds: string[]
): PublicPlayer[] {
  const readySet = new Set(readyPlayerIds);
  return Object.values(players)
    .sort((a, b) => a.joinedAt - b.joinedAt)
    .map(p => ({
      id: p.id,
      name: p.name,
      color: p.color,
      balance: p.balance,
      connected: p.connected,
      left: p.left,
      isHost: p.id === hostId,
      isReady: readySet.has(p.id),
      currentBetTotal: sumBets(bets[p.id]),
      lastRoundNet: p.lastRoundNet,
      roundsWon: p.roundsWon,
      totalWon: p.totalWon,
      bestRoundNet: p.bestRoundNet,
    }));
}

export function buildMatchHighlights(history: RoundHistoryEntry[]): MatchHighlights {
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
