import assert from 'node:assert/strict';
import test from 'node:test';
import { SHIRT_COLORS, TROUSER_COLORS } from '../src/config.ts';
import {
  applyCreditRepayment,
  buildDisclosedMixedNotes,
  buildLeaderboard,
  buildMatchHighlights,
  calculateRoundPayouts,
  countDice,
  generateRoomCode,
  isAllUnique,
  isValidCreditAmount,
  isValidDenomination,
  isValidDieNumber,
  isValidReaction,
  normalizeRoomCode,
  rollDice,
  rollDiceFromSeed,
  sanitizeAppearance,
  sanitizeChatText,
  sanitizeConfig,
  sanitizeName,
  sanitizePin,
  sha256Hex,
  toPublicPlayers,
} from '../src/rules.ts';
import type { PlayerState, StoredRoundHistoryEntry } from '../src/types.ts';

function makePlayer(id: string, name: string, overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    id,
    tokenHash: `hash-${id}`,
    name,
    seatIndex: 0,
    appearance: { shirtColor: SHIRT_COLORS[0].hex, trouserColor: TROUSER_COLORS[0].hex },
    balance: 2000,
    debt: 0,
    totalCreditReceived: 0,
    totalDebtRepaid: 0,
    totalWagered: 0,
    totalEarnings: 0,
    processedCreditIds: [],
    connected: true,
    left: false,
    joinedAt: 1000,
    disconnectedAt: null,
    lastChatAt: 0,
    lastReactionAt: 0,
    lastRoundNotes: [],
    roundsPlayed: 0,
    roundsWon: 0,
    bestRoundNet: 0,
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

test('denominations allow exactly 100, 200, 500, 1000, 2000 (no 50)', () => {
  for (const d of [100, 200, 500, 1000, 2000]) {
    assert.equal(isValidDenomination(d), true);
  }
  for (const bad of [0, 50, 75, 150, 300, 5000, -100, Number.NaN, 100.5]) {
    assert.equal(isValidDenomination(bad), false);
  }
});

test('config, appearance, reaction, chat, and credit validation', () => {
  assert.deepEqual(
    sanitizeConfig({
      roomName: '  Morning   Table ',
      isPublic: true,
      maxPlayers: 6,
      durationMinutes: 999,
      bettingSeconds: 15,
      startingCoins: 5000,
      creditLimit: 2000,
      tableLayout: 'split',
    }),
    {
      roomName: 'Morning Table',
      isPublic: true,
      isLocked: false,
      hasPin: false,
      maxPlayers: 6,
      durationMinutes: 10,
      bettingSeconds: 15,
      startingCoins: 5000,
      creditLimit: 2000,
      tableLayout: 'split',
    }
  );
  assert.equal(sanitizeConfig({ tableLayout: 'columns' }).tableLayout, 'columns');
  assert.equal(sanitizeConfig({ tableLayout: 'bogus' as 'classic' }).tableLayout, 'classic');
  assert.equal(sanitizePin('1234'), '1234');
  assert.equal(sanitizePin('ab'), null);
  assert.equal(sanitizePin('bad pin!'), null);
  assert.equal(sanitizeName('  Raju\u0000\u200B   Bhai  '), 'Raju Bhai');
  assert.equal(sanitizeName('   '), null);
  assert.equal(sanitizeName('\u202E\u200B'), null);
  assert.equal(sanitizeChatText('   \u0007  '), null);
  assert.equal(isValidDieNumber(1), true);
  assert.equal(isValidDieNumber(7), false);
  assert.equal(isValidReaction('facepalm'), true);
  assert.equal(isValidReaction('dance'), false);
  assert.equal(isValidCreditAmount(500), true);
  assert.equal(isValidCreditAmount(1000), true);
  assert.equal(isValidCreditAmount(2000), true);
  assert.equal(isValidCreditAmount(250), false);

  // Appearance rejects arbitrary hex colors outside curated palette
  const badApp = sanitizeAppearance({ shirtColor: '#FF00FF', trouserColor: TROUSER_COLORS[2].hex });
  assert.equal(badApp.shirtColor, SHIRT_COLORS[0].hex);
  assert.equal(badApp.trouserColor, TROUSER_COLORS[2].hex);
});

test('rollDice produces 6 values in 1..6', () => {
  for (let i = 0; i < 40; i++) {
    const rolled = rollDice();
    assert.equal(rolled.length, 6);
    assert.ok(rolled.every(v => v >= 1 && v <= 6 && Number.isInteger(v)));
  }
});

test('public players projection strips all private financial fields', () => {
  const pub = toPublicPlayers(
    {
      a: makePlayer('a', 'Sita', { balance: 9999, debt: 500, totalWagered: 3000, totalEarnings: 4000 }),
    },
    'a',
    ['a']
  );
  const keys = Object.keys(pub[0]);
  assert.deepEqual(
    keys.sort(),
    ['appearance', 'connected', 'id', 'isHost', 'isReady', 'left', 'name', 'seatIndex']
  );
});

test('credit automatic repayment handles partial, full, and zero debt safely', () => {
  // Partial repayment
  assert.deepEqual(applyCreditRepayment(0, 1000, 400), {
    repayment: 400,
    remainingEarnings: 0,
    newDebt: 600,
    newBalance: 0,
  });
  // Full repayment with leftover credited to spendable balance
  assert.deepEqual(applyCreditRepayment(100, 600, 1000), {
    repayment: 600,
    remainingEarnings: 400,
    newDebt: 0,
    newBalance: 500,
  });
  // Zero debt keeps full earnings
  assert.deepEqual(applyCreditRepayment(200, 0, 500), {
    repayment: 0,
    remainingEarnings: 500,
    newDebt: 0,
    newBalance: 700,
  });
});

test('calculateRoundPayouts computes 2+, single, miss, debt repayment, and house discard', () => {
  const players = {
    a: makePlayer('a', 'Raju', { balance: 0, debt: 300 }),
    b: makePlayer('b', 'Meena', { balance: 1500, debt: 0 }),
  };

  const normal = calculateRoundPayouts(
    { a: { 4: 200, 2: 100 }, b: { 4: 500 } },
    players,
    [4, 4, 2, 3, 5, 1]
  );
  assert.equal(normal.allUnique, false);
  assert.equal(normal.payouts.a.incomingEarnings, 400);
  assert.equal(normal.payouts.a.debtRepaid, 300);
  assert.equal(normal.payouts.a.creditedToBalance, 100);
  assert.equal(normal.payouts.a.debtAfter, 0);
  assert.equal(normal.payouts.a.balanceAfter, 100);
  assert.equal(normal.payouts.a.net, 100);

  assert.equal(isAllUnique([1, 2, 3, 4, 5, 6]), true);
  const discard = calculateRoundPayouts({ a: { 1: 100, 6: 200 } }, players, [6, 5, 4, 3, 2, 1]);
  assert.equal(discard.allUnique, true);
  assert.equal(discard.payouts.a.incomingEarnings, 0);
  assert.equal(discard.payouts.a.debtRepaid, 0);
  assert.equal(discard.payouts.a.net, -300);
  assert.ok(discard.payouts.a.details.every(d => d.reason === 'house_discard'));
});

test('deterministic final note mixing produces identical layout across calls', () => {
  const archive = [
    { number: 1 as const, denomination: 100 as const },
    { number: 1 as const, denomination: 500 as const },
    { number: 1 as const, denomination: 2000 as const },
    { number: 4 as const, denomination: 200 as const },
  ];
  const run1 = buildDisclosedMixedNotes(archive, 'ROOM42:12345');
  const run2 = buildDisclosedMixedNotes(archive, 'ROOM42:12345');
  assert.deepEqual(run1, run2);
  assert.equal(run1[1].length, 3);
  assert.equal(run1[4].length, 1);
  assert.equal('owner' in run1[1][0], false);
});

test('provably fair rollDiceFromSeed is deterministic and verifiable', async () => {
  const seed = '00112233445566778899aabbccddeeff';
  const commit = await sha256Hex(seed);
  assert.equal(commit.length, 64);
  const r1 = await rollDiceFromSeed(seed);
  const r2 = await rollDiceFromSeed(seed);
  assert.deepEqual(r1, r2);
  assert.equal(r1.length, 6);
  assert.ok(r1.every(v => v >= 1 && v <= 6));
});

test('buildLeaderboard ranks by net (balance - debt) with competition ties', () => {
  const players = {
    a: makePlayer('a', 'Alice', { balance: 2500, debt: 500, totalEarnings: 900, joinedAt: 2 }), // net bal 2000
    b: makePlayer('b', 'Bob', { balance: 2000, debt: 0, totalEarnings: 700, joinedAt: 1 }),     // net bal 2000
    c: makePlayer('c', 'Cara', { balance: 0, debt: 1000, totalEarnings: 0, joinedAt: 3 }),     // net bal -1000
  };
  const lb = buildLeaderboard(players, 2000);
  assert.deepEqual(lb.map(e => [e.name, e.rank, e.netResult]), [
    ['Alice', 1, 0],
    ['Bob', 1, 0],
    ['Cara', 3, -3000],
  ]);

  const history: StoredRoundHistoryEntry[] = [
    {
      round: 1,
      timestamp: 1,
      results: [4, 4, 4, 2, 2, 1],
      counts: countDice([4, 4, 4, 2, 2, 1]),
      allUnique: false,
      commitHash: null,
      revealedSeed: null,
      biggestWin: { playerId: 'a', playerName: 'Alice', net: 400 },
    },
  ];
  const hl = buildMatchHighlights(history);
  assert.equal(hl.hotNumber, 4);
  assert.equal(hl.hotCount, 3);
});
