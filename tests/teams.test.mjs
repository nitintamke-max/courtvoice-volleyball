import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PLAYERS,
  balanceTeams,
  movePlayerBetweenTeams,
  reconcileAssignment,
  summarizeSplit,
} from '../src/teams.js';

function makePlayers(count) {
  return DEFAULT_PLAYERS.slice(0, count).map((p, idx) => ({
    ...p,
    present: idx < count,
  }));
}

test('10 players divide evenly into 5 vs 5 balanced teams', () => {
  const players = makePlayers(10);
  const res = balanceTeams(players);
  assert.equal(res.stats.countA, 5);
  assert.equal(res.stats.countB, 5);
  assert.equal(res.stats.isOdd, false);
  assert.ok(res.stats.ratingDiff <= 1, `Expected balanced skill diff <= 1, got ${res.stats.ratingDiff}`);
});

test('11 players divide into 6 vs 5 with odd-count note', () => {
  const players = makePlayers(11);
  const res = balanceTeams(players);
  assert.equal(res.stats.total, 11);
  assert.equal(Math.abs(res.stats.countA - res.stats.countB), 1);
  assert.equal(res.stats.isOdd, true);
  assert.match(res.stats.note, /Odd count \(11\)/);
});

test('12 players divide evenly into 6 vs 6 balanced teams', () => {
  const players = makePlayers(12);
  const res = balanceTeams(players);
  assert.equal(res.stats.countA, 6);
  assert.equal(res.stats.countB, 6);
  assert.equal(res.stats.isOdd, false);
  assert.ok(res.stats.ratingDiff <= 1, `Expected balanced skill diff <= 1, got ${res.stats.ratingDiff}`);
});

test('manual move swaps a player between teams cleanly without duplication', () => {
  const players = makePlayers(12);
  const initial = balanceTeams(players);
  const playerToMove = initial.teamA[0];

  const moved = movePlayerBetweenTeams(initial, playerToMove, 'B');
  assert.equal(moved.teamA.includes(playerToMove), false);
  assert.equal(moved.teamB.includes(playerToMove), true);
  assert.equal(moved.teamA.length, 5);
  assert.equal(moved.teamB.length, 7);

  const summary = summarizeSplit(players, moved.teamA, moved.teamB);
  assert.equal(summary.isOdd, false);
  assert.equal(summary.isUneven, true);
  assert.match(summary.note, /Uneven split \(12\): 5 vs 7/);
});

test('attendance toggle reconciles absent players out of teams', () => {
  const players = makePlayers(12);
  const initial = balanceTeams(players);
  const absentId = initial.teamB[0];
  players.find((p) => p.id === absentId).present = false;

  const rec = reconcileAssignment(players, initial);
  assert.equal(rec.teamB.includes(absentId), false);
  assert.equal(rec.teamA.length + rec.teamB.length, 11);
});
