import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RULES,
  createMatch,
  scorePoint,
  undoLastPoint,
  getScoreSituation,
  getSetTarget,
  updateTeamName,
  startNextSet,
} from '../src/scoring.js';

function scoreMany(state, team, count) {
  let s = state;
  let lastEvent = null;
  for (let i = 0; i < count; i++) {
    const res = scorePoint(s, team, 'manual');
    s = res.state;
    lastEvent = res.event;
  }
  return { state: s, event: lastEvent };
}

test('default rules are best of 3 (25 / 25 / 15) win by 2', () => {
  assert.equal(DEFAULT_RULES.bestOf, 3);
  assert.equal(getSetTarget(1, DEFAULT_RULES), 25);
  assert.equal(getSetTarget(2, DEFAULT_RULES), 25);
  assert.equal(getSetTarget(3, DEFAULT_RULES), 15);
  assert.equal(DEFAULT_RULES.winBy, 2);
});

test('set 1 win requires at least 2-point lead (deuce handled)', () => {
  let s = createMatch({ teamAName: 'Warriors', teamBName: 'Eagles' });
  s = scoreMany(s, 'A', 24).state;
  s = scoreMany(s, 'B', 24).state;

  assert.equal(getScoreSituation(s).type, 'deuce');

  // 25-24 should NOT win set
  let res = scorePoint(s, 'A');
  s = res.state;
  assert.equal(res.event.type, 'point');
  assert.equal(s.currentSet, 1);
  assert.equal(s.scores.A, 25);
  assert.equal(s.scores.B, 24);
  assert.equal(getScoreSituation(s).type, 'set_point');

  // 25-25 back to deuce
  s = scorePoint(s, 'B').state;
  assert.equal(getScoreSituation(s).type, 'deuce');

  // 27-25 wins Set 1 and auto-advances to Set 2
  s = scorePoint(s, 'A').state;
  res = scorePoint(s, 'A');
  s = res.state;
  assert.equal(res.event.type, 'set_won');
  assert.equal(res.event.winner, 'A');
  assert.equal(s.setsWon.A, 1);
  assert.equal(s.currentSet, 2);
  assert.equal(s.scores.A, 0);
  assert.equal(s.scores.B, 0);
  assert.deepEqual(s.completedSets[0], { setNumber: 1, A: 27, B: 25, winner: 'A', target: 25 });
});

test('full best-of-3 match completion with 15-point deciding set', () => {
  let s = createMatch({ teamAName: 'Tigers', teamBName: 'Lions' });

  // Set 1: Tigers win 25-20
  s = scoreMany(s, 'B', 20).state;
  s = scoreMany(s, 'A', 25).state;
  assert.equal(s.setsWon.A, 1);
  assert.equal(s.currentSet, 2);

  // Set 2: Lions win 25-22
  s = scoreMany(s, 'A', 22).state;
  s = scoreMany(s, 'B', 25).state;
  assert.equal(s.setsWon.B, 1);
  assert.equal(s.currentSet, 3);
  assert.equal(getSetTarget(3, s.rules), 15);

  // Set 3: Deuce 14-14 then Lions reach 15 (match point), win 16-14
  s = scoreMany(s, 'A', 14).state;
  s = scoreMany(s, 'B', 14).state;
  assert.equal(getScoreSituation(s).type, 'deuce');

  s = scorePoint(s, 'B').state;
  assert.equal(getScoreSituation(s).type, 'match_point');
  assert.equal(getScoreSituation(s).team, 'B');

  const finalRes = scorePoint(s, 'B');
  s = finalRes.state;
  assert.equal(finalRes.event.type, 'match_won');
  assert.equal(s.status, 'completed');
  assert.equal(s.winner, 'B');
  assert.equal(s.setsWon.A, 1);
  assert.equal(s.setsWon.B, 2);

  // Scoring after match completion is rejected
  const after = scorePoint(s, 'A');
  assert.equal(after.event.type, 'ignored_match_over');
  assert.equal(after.state.scores.A, 14);
});

test('undo reverts points, set wins, and match completion cleanly', () => {
  let s = createMatch({
    teamAName: 'Red',
    teamBName: 'Blue',
    rules: { bestOf: 3, regularSetPoints: 5, decidingSetPoints: 5, winBy: 2 },
  });

  s = scoreMany(s, 'A', 5).state; // Set 1 won by A
  assert.equal(s.setsWon.A, 1);
  assert.equal(s.currentSet, 2);

  // Undo set-winning point -> back to 4-0 in Set 1
  s = undoLastPoint(s).state;
  assert.equal(s.currentSet, 1);
  assert.equal(s.setsWon.A, 0);
  assert.equal(s.scores.A, 4);
  assert.equal(s.completedSets.length, 0);

  // Re-score to complete entire match (2-0)
  s = scorePoint(s, 'A').state;
  s = scoreMany(s, 'A', 5).state;
  assert.equal(s.status, 'completed');
  assert.equal(s.winner, 'A');

  // Undo match-winning point -> match active again!
  s = undoLastPoint(s).state;
  assert.equal(s.status, 'active');
  assert.equal(s.winner, null);
  assert.equal(s.currentSet, 2);
  assert.equal(s.scores.A, 4);
  assert.equal(s.setsWon.A, 1);
});

test('manual next-set mode pauses on set_break when autoAdvanceSet is false', () => {
  let s = createMatch({
    rules: { bestOf: 3, regularSetPoints: 5, decidingSetPoints: 5, winBy: 2, autoAdvanceSet: false },
  });
  s = scoreMany(s, 'A', 5).state;
  assert.equal(s.status, 'set_break');
  assert.equal(s.pendingNextSet, true);
  assert.equal(s.currentSet, 1);

  s = startNextSet(s);
  assert.equal(s.status, 'active');
  assert.equal(s.currentSet, 2);
  assert.equal(s.scores.A, 0);
});

test('team names can be changed mid-match without losing score', () => {
  let s = createMatch({ teamAName: 'Team A', teamBName: 'Team B' });
  s = scoreMany(s, 'A', 7).state;
  s = updateTeamName(s, 'A', 'Morning Spikers', 'spikers, सुबह');
  assert.equal(s.teams.A.name, 'Morning Spikers');
  assert.equal(s.teams.A.alias, 'spikers, सुबह');
  assert.equal(s.scores.A, 7);
});
