import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLeaderboard,
  buildMatchHighlights,
  calculateRoundPayouts,
  countDice,
  generateRoomCode,
  isAllUnique,
  isValidBetAmount,
  isValidDieNumber,
  normalizeRoomCode,
  rollDice,
  sanitizeChatText,
  sanitizeConfig,
  sanitizeName,
} from '../src/rules.ts';
import type { PlayerState, RoundHistoryEntry } from '../src/types.ts';

function makePlayer(id: string, name: string, overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    id,
    tokenHash: `hash-${id}`,
    name,
    color: '#B82925',
    balance: 1000,
    connected: true,
    left: false,
    joinedAt: 1000,
    disconnectedAt: null,
    lastChatAt: 0,
    lastBets: {},
    totalWon: 0,
    totalLost: 0,
    roundsPlayed: 0,
    roundsWon: 0,
    bestRoundNet: 0,
    lastRoundNet: 0,
    ...overrides,
  };
}

test('room code generation & normalization', () => {
  for (let i = 0; i < 30; i++) {
    const code = generateRoomCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.equal(normalizeRoomCode(`  ${code.toLowerCase()} `), code);
  }
  assert.equal(normalizeRoomCode('ABC'), null);
  assert.equal(normalizeRoomCode('0O1I23'), null);
});

test('config, name, chat, and bet validation', () => {
  assert.deepEqual(
    sanitizeConfig({ durationMinutes: 999, bettingSeconds: 15, startingCoins: 2000, allowDebt: true }),
    { durationMinutes: 5, bettingSeconds: 15, startingCoins: 2000, allowDebt: true }
  );
  assert.equal(sanitizeName('  Alice\u0000   Smith  '), 'Alice Smith');
  assert.equal(sanitizeName('   ', 'FallbackName'), 'FallbackName');
  assert.equal(sanitizeChatText('   \u0007  '), null);
  assert.equal(sanitizeChatText('hello world'), 'hello world');

  assert.equal(isValidDieNumber(1), true);
  assert.equal(isValidDieNumber(6), true);
  assert.equal(isValidDieNumber(0), false);
  assert.equal(isValidDieNumber(7), false);
  assert.equal(isValidDieNumber(2.5), false);

  assert.equal(isValidBetAmount(50), true);
  assert.equal(isValidBetAmount(1000), true);
  assert.equal(isValidBetAmount(75), false);
  assert.equal(isValidBetAmount(-100), false);
  assert.equal(isValidBetAmount(200_000), false);
  assert.equal(isValidBetAmount(Number.NaN), false);
});

test('rollDice produces 6 values in 1..6', () => {
  for (let i = 0; i < 50; i++) {
    const rolled = rollDice();
    assert.equal(rolled.length, 6);
    assert.ok(rolled.every(v => v >= 1 && v <= 6 && Number.isInteger(v)));
  }
});

test('countDice & isAllUnique', () => {
  assert.equal(isAllUnique([1, 2, 3, 4, 5, 6]), true);
  assert.equal(isAllUnique([6, 4, 2, 5, 1, 3]), true);
  assert.equal(isAllUnique([1, 2, 3, 4, 5, 5]), false);
  assert.deepEqual(countDice([4, 4, 4, 2, 1, 6]), { 1: 1, 2: 1, 3: 0, 4: 3, 5: 0, 6: 1 });
});

test('calculateRoundPayouts handles 2+, single, miss, mixed, and house discard', () => {
  const players = {
    a: makePlayer('a', 'Alice'),
    b: makePlayer('b', 'Bob'),
  };

  // Two 4s, one 2, zero 6s
  const normal = calculateRoundPayouts(
    {
      a: { 4: 100, 2: 100, 6: 50 },
      b: { 4: 200 },
    },
    players,
    [4, 4, 2, 3, 5, 1]
  );

  assert.equal(normal.allUnique, false);
  assert.equal(normal.payouts.a.totalBet, 250);
  assert.equal(normal.payouts.a.credited, 200);
  assert.equal(normal.payouts.a.net, -50);
  assert.deepEqual(normal.payouts.a.details[0], {
    number: 2, bet: 100, count: 1, credit: 0, net: -100, won: false, reason: 'single',
  });
  assert.deepEqual(normal.payouts.a.details[1], {
    number: 4, bet: 100, count: 2, credit: 200, net: 100, won: true, reason: 'match',
  });
  assert.deepEqual(normal.payouts.a.details[2], {
    number: 6, bet: 50, count: 0, credit: 0, net: -50, won: false, reason: 'miss',
  });
  assert.equal(normal.payouts.b.credited, 400);
  assert.equal(normal.payouts.b.net, 200);
  assert.deepEqual(normal.biggestWin, { playerId: 'b', playerName: 'Bob', net: 200 });

  // House discard: 1-2-3-4-5-6 loses everything
  const discard = calculateRoundPayouts({ a: { 1: 100, 6: 200 } }, players, [6, 5, 4, 3, 2, 1]);
  assert.equal(discard.allUnique, true);
  assert.equal(discard.payouts.a.credited, 0);
  assert.equal(discard.payouts.a.net, -300);
  assert.ok(discard.payouts.a.details.every(d => d.reason === 'house_discard' && d.count === 1));
  assert.equal(discard.biggestWin, null);
});

test('buildLeaderboard assigns competition ranks for ties and highlights compute stats', () => {
  const players = {
    a: makePlayer('a', 'Alice', { balance: 1500, totalWon: 600, joinedAt: 2 }),
    b: makePlayer('b', 'Bob', { balance: 1500, totalWon: 400, joinedAt: 1 }),
    c: makePlayer('c', 'Cara', { balance: 800, totalWon: 100, joinedAt: 3 }),
  };

  const lb = buildLeaderboard(players, 1000);
  assert.deepEqual(lb.map(e => [e.name, e.rank, e.netFromStart]), [
    ['Alice', 1, 500],
    ['Bob', 1, 500],
    ['Cara', 3, -200],
  ]);

  const history: RoundHistoryEntry[] = [
    {
      round: 1,
      timestamp: 1,
      results: [4, 4, 4, 2, 2, 1],
      counts: countDice([4, 4, 4, 2, 2, 1]),
      allUnique: false,
      biggestWin: { playerId: 'a', playerName: 'Alice', net: 200 },
    },
    {
      round: 2,
      timestamp: 2,
      results: [1, 2, 3, 4, 5, 6],
      counts: countDice([1, 2, 3, 4, 5, 6]),
      allUnique: true,
      biggestWin: null,
    },
  ];

  const hl = buildMatchHighlights(history);
  assert.equal(hl.totalRounds, 2);
  assert.equal(hl.houseDiscards, 1);
  assert.equal(hl.hotNumber, 4);
  assert.equal(hl.hotCount, 4);
  assert.deepEqual(hl.biggestRoundWin, { round: 1, playerName: 'Alice', net: 200 });
});
