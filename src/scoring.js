/**
 * CourtVoice — Volleyball Scoring Engine
 * Pure, immutable-style state transitions for easy testing and rock-solid Undo.
 */

export const DEFAULT_RULES = {
  bestOf: 3,              // 1, 3, or 5
  regularSetPoints: 25,   // Target for non-deciding sets
  decidingSetPoints: 15,  // Target for final deciding set
  winBy: 2,               // Minimum lead required to win a set
  pointCap: 0,            // 0 = no cap (unlimited deuce)
  announceSideSwitch: true,
  autoAdvanceSet: true,
};

export function setsToWin(rules) {
  return Math.floor((rules.bestOf || 3) / 2) + 1;
}

export function getSetTarget(setNumber, rules) {
  const bestOf = rules.bestOf || 3;
  if (bestOf > 1 && setNumber === bestOf) {
    return rules.decidingSetPoints || 15;
  }
  return rules.regularSetPoints || 25;
}

export function normalizeRules(input = {}) {
  const bestOf = [1, 3, 5].includes(Number(input.bestOf)) ? Number(input.bestOf) : DEFAULT_RULES.bestOf;
  const clamp = (val, min, max, fallback) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };
  return {
    bestOf,
    regularSetPoints: clamp(input.regularSetPoints, 5, 50, DEFAULT_RULES.regularSetPoints),
    decidingSetPoints: clamp(input.decidingSetPoints, 5, 50, DEFAULT_RULES.decidingSetPoints),
    winBy: clamp(input.winBy, 1, 5, DEFAULT_RULES.winBy),
    pointCap: clamp(input.pointCap, 0, 60, 0),
    announceSideSwitch: input.announceSideSwitch !== false,
    autoAdvanceSet: input.autoAdvanceSet !== false,
  };
}

export function createMatchState({
  teamAName = 'Warriors',
  teamBName = 'Eagles',
  teamAAlias = '',
  teamBAlias = '',
  rules = DEFAULT_RULES,
  roster = { teamA: [], teamB: [] },
  serving = 'A',
} = {}) {
  const cleanRules = normalizeRules(rules);
  return {
    id: `match_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    completedAt: null,
    rules: cleanRules,
    teams: {
      A: {
        name: String(teamAName || 'Team A').trim() || 'Team A',
        alias: String(teamAAlias || '').trim(),
      },
      B: {
        name: String(teamBName || 'Team B').trim() || 'Team B',
      },
    },
    roster: {
      teamA: Array.isArray(roster.teamA) ? [...roster.teamA] : [],
      teamB: Array.isArray(roster.teamB) ? [...roster.teamB] : [],
    },
    currentSet: 1,
    scores: { A: 0, B: 0 },
    setsWon: { A: 0, B: 0 },
    completedSets: [], // [{ setNumber, A, B, winner, target }]
    serving: serving === 'B' ? 'B' : 'A',
    winner: null, // 'A' | 'B' | null
    status: 'active', // 'active' | 'set_break' | 'completed'
    pendingNextSet: false,
    sidesSwapped: false,
    history: [], // Undo stack of snapshots
    eventLog: [], // Readable scoring events
  };
}

// Keep teamBAlias safely initialized in createMatchState
export function createMatch(options = {}) {
  const state = createMatchState(options);
  state.teams.B.alias = String(options.teamBAlias || '').trim();
  return state;
}

export function checkSetWinner(scoreA, scoreB, setNumber, rules) {
  const target = getSetTarget(setNumber, rules);
  const winBy = rules.winBy ?? 2;
  const cap = rules.pointCap ?? 0;

  if (cap > 0 && cap >= target) {
    if (scoreA >= cap && scoreA > scoreB) return 'A';
    if (scoreB >= cap && scoreB > scoreA) return 'B';
  }
  if (scoreA >= target && scoreA - scoreB >= winBy) return 'A';
  if (scoreB >= target && scoreB - scoreA >= winBy) return 'B';
  return null;
}

/**
 * Returns 'set_point' | 'match_point' | 'deuce' | null info for UI badges and voice announcements.
 */
export function getScoreSituation(state) {
  if (state.status === 'completed' || state.winner) {
    return { type: 'match_over', winner: state.winner };
  }
  const target = getSetTarget(state.currentSet, state.rules);
  const winBy = state.rules.winBy ?? 2;
  const needed = setsToWin(state.rules);
  const { A, B } = state.scores;

  if (winBy >= 2 && A >= target - 1 && B >= target - 1 && A === B) {
    return { type: 'deuce', target };
  }

  const aWouldWinSet = checkSetWinner(A + 1, B, state.currentSet, state.rules) === 'A';
  const bWouldWinSet = checkSetWinner(A, B + 1, state.currentSet, state.rules) === 'B';

  if (aWouldWinSet) {
    const isMatchPoint = state.setsWon.A + 1 >= needed;
    return { type: isMatchPoint ? 'match_point' : 'set_point', team: 'A', target };
  }
  if (bWouldWinSet) {
    const isMatchPoint = state.setsWon.B + 1 >= needed;
    return { type: isMatchPoint ? 'match_point' : 'set_point', team: 'B', target };
  }
  return { type: 'normal', target };
}

function makeSnapshot(state) {
  return {
    currentSet: state.currentSet,
    scores: { ...state.scores },
    setsWon: { ...state.setsWon },
    completedSets: state.completedSets.map((s) => ({ ...s })),
    serving: state.serving,
    winner: state.winner,
    status: state.status,
    pendingNextSet: state.pendingNextSet,
    completedAt: state.completedAt,
    sidesSwapped: state.sidesSwapped,
  };
}

/**
 * Add 1 point to team ('A' or 'B'). Returns { state, event }.
 * event.type: 'point' | 'set_won' | 'match_won' | 'ignored_match_over' | 'ignored_set_break'
 */
export function scorePoint(prevState, team, source = 'manual', transcript = '') {
  if (team !== 'A' && team !== 'B') {
    return { state: prevState, event: { type: 'invalid_team' } };
  }
  if (prevState.status === 'completed' || prevState.winner) {
    return { state: prevState, event: { type: 'ignored_match_over' } };
  }

  // If user scores while on set break, auto-advance cleanly first
  let baseState = prevState;
  if (prevState.status === 'set_break' && prevState.pendingNextSet) {
    baseState = startNextSet(prevState);
  }

  const snapshot = makeSnapshot(prevState);
  const nextScores = { ...baseState.scores, [team]: baseState.scores[team] + 1 };
  const target = getSetTarget(baseState.currentSet, baseState.rules);
  const setWinner = checkSetWinner(nextScores.A, nextScores.B, baseState.currentSet, baseState.rules);

  const label = `${baseState.teams[team].name} +1 (${nextScores.A}–${nextScores.B})`;
  const logEntry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    at: new Date().toISOString(),
    team,
    source,
    transcript,
    setNumber: baseState.currentSet,
    scoreAfter: { ...nextScores },
    label,
  };

  let nextState = {
    ...baseState,
    scores: nextScores,
    serving: team,
    history: [...prevState.history.slice(-199), snapshot],
    eventLog: [...prevState.eventLog.slice(-99), { ...logEntry }],
  };

  if (setWinner) {
    const finishedSet = {
      setNumber: baseState.currentSet,
      A: nextScores.A,
      B: nextScores.B,
      winner: setWinner,
      target,
    };
    const nextSetsWon = { ...baseState.setsWon, [setWinner]: baseState.setsWon[setWinner] + 1 };
    const nextCompletedSets = [...baseState.completedSets, finishedSet];
    const needed = setsToWin(baseState.rules);

    if (nextSetsWon[setWinner] >= needed) {
      nextState = {
        ...nextState,
        setsWon: nextSetsWon,
        completedSets: nextCompletedSets,
        winner: setWinner,
        status: 'completed',
        pendingNextSet: false,
        completedAt: new Date().toISOString(),
      };
      return {
        state: nextState,
        event: {
          type: 'match_won',
          team,
          winner: setWinner,
          setNumber: finishedSet.setNumber,
          setScore: { A: finishedSet.A, B: finishedSet.B },
          setsWon: { ...nextSetsWon },
          source,
          transcript,
        },
      };
    }

    // Set won, match continues
    if (baseState.rules.autoAdvanceSet) {
      nextState = {
        ...nextState,
        setsWon: nextSetsWon,
        completedSets: nextCompletedSets,
        currentSet: baseState.currentSet + 1,
        scores: { A: 0, B: 0 },
        status: 'active',
        pendingNextSet: false,
        sidesSwapped: baseState.rules.announceSideSwitch ? !baseState.sidesSwapped : baseState.sidesSwapped,
      };
    } else {
      nextState = {
        ...nextState,
        setsWon: nextSetsWon,
        completedSets: nextCompletedSets,
        status: 'set_break',
        pendingNextSet: true,
      };
    }
    return {
      state: nextState,
      event: {
        type: 'set_won',
        team,
        winner: setWinner,
        setNumber: finishedSet.setNumber,
        nextSet: finishedSet.setNumber + 1,
        setScore: { A: finishedSet.A, B: finishedSet.B },
        setsWon: { ...nextSetsWon },
        sideSwitch: Boolean(baseState.rules.announceSideSwitch),
        source,
        transcript,
      },
    };
  }

  return {
    state: nextState,
    event: {
      type: 'point',
      team,
      scores: { ...nextScores },
      setNumber: baseState.currentSet,
      situation: getScoreSituation(nextState),
      source,
      transcript,
    },
  };
}

export function startNextSet(state) {
  if (!state.pendingNextSet || state.status === 'completed') return state;
  return {
    ...state,
    currentSet: state.currentSet + 1,
    scores: { A: 0, B: 0 },
    status: 'active',
    pendingNextSet: false,
    sidesSwapped: state.rules.announceSideSwitch ? !state.sidesSwapped : state.sidesSwapped,
  };
}

export function undoLastPoint(state) {
  if (!state.history || state.history.length === 0) {
    return { state, event: { type: 'nothing_to_undo' } };
  }
  const previous = state.history[state.history.length - 1];
  const lastLog = state.eventLog[state.eventLog.length - 1] || null;
  const nextState = {
    ...state,
    currentSet: previous.currentSet,
    scores: { ...previous.scores },
    setsWon: { ...previous.setsWon },
    completedSets: previous.completedSets.map((s) => ({ ...s })),
    serving: previous.serving,
    winner: previous.winner,
    status: previous.status,
    pendingNextSet: previous.pendingNextSet,
    completedAt: previous.completedAt,
    sidesSwapped: previous.sidesSwapped,
    history: state.history.slice(0, -1),
    eventLog: state.eventLog.slice(0, -1),
  };
  return {
    state: nextState,
    event: {
      type: 'undo',
      undone: lastLog,
      scores: { ...nextState.scores },
      setNumber: nextState.currentSet,
    },
  };
}

export function updateTeamName(state, team, name, alias = undefined) {
  if (team !== 'A' && team !== 'B') return state;
  const trimmed = String(name || '').trim() || (team === 'A' ? 'Team A' : 'Team B');
  return {
    ...state,
    teams: {
      ...state.teams,
      [team]: {
        name: trimmed,
        alias: alias !== undefined ? String(alias || '').trim() : state.teams[team].alias,
      },
    },
  };
}

export function updateMatchRules(state, newRules) {
  const clean = normalizeRules({ ...state.rules, ...newRules });
  return {
    ...state,
    rules: clean,
  };
}

export function toggleServe(state) {
  return {
    ...state,
    serving: state.serving === 'A' ? 'B' : 'A',
  };
}

export function toggleSides(state) {
  return {
    ...state,
    sidesSwapped: !state.sidesSwapped,
  };
}
