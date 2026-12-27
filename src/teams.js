/**
 * CourtVoice — Daily Player Attendance & Team Balancing Module
 */

export const DEFAULT_PLAYERS = [
  { id: 'p_arjun', name: 'Arjun', rating: 4, present: true },
  { id: 'p_vikram', name: 'Vikram', rating: 4, present: true },
  { id: 'p_karthik', name: 'Karthik', rating: 3, present: true },
  { id: 'p_rohan', name: 'Rohan', rating: 3, present: true },
  { id: 'p_siddharth', name: 'Siddharth', rating: 3, present: true },
  { id: 'p_amit', name: 'Amit', rating: 4, present: true },
  { id: 'p_deepak', name: 'Deepak', rating: 2, present: true },
  { id: 'p_nikhil', name: 'Nikhil', rating: 3, present: true },
  { id: 'p_prashanth', name: 'Prashanth', rating: 2, present: true },
  { id: 'p_rahul', name: 'Rahul', rating: 3, present: true },
  { id: 'p_suresh', name: 'Suresh', rating: 3, present: true },
  { id: 'p_kiran', name: 'Kiran', rating: 2, present: true },
];

export function createPlayer(name, rating = 3, present = true) {
  const cleanName = String(name || '').trim();
  if (!cleanName) return null;
  const r = Math.min(5, Math.max(1, Math.round(Number(rating) || 3)));
  return {
    id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    rating: r,
    present: Boolean(present),
  };
}

/**
 * Balanced snake-draft division of present players into two teams.
 * Uses optional shuffle within equal ratings so daily teams stay fresh and fair.
 * Handles 10 (5v5), 11 (6v5), 12 (6v6), or any player count cleanly.
 */
export function balanceTeams(players, { shuffle = false, rng = Math.random } = {}) {
  const present = players.filter((p) => p.present);
  const working = present.map((p) => ({
    ...p,
    _tie: shuffle ? rng() : 0,
  }));

  working.sort((a, b) => {
    const diff = (b.rating || 3) - (a.rating || 3);
    if (diff !== 0) return diff;
    if (shuffle) return a._tie - b._tie;
    return a.name.localeCompare(b.name);
  });

  const teamA = [];
  const teamB = [];
  let sumA = 0;
  let sumB = 0;

  // Greedy balance with strict count balance (max difference of 1 player)
  for (const player of working) {
    const r = Number(player.rating) || 3;
    let assignTo;
    if (teamA.length < teamB.length) {
      assignTo = 'A';
    } else if (teamB.length < teamA.length) {
      assignTo = 'B';
    } else if (sumA < sumB) {
      assignTo = 'A';
    } else if (sumB < sumA) {
      assignTo = 'B';
    } else {
      assignTo = shuffle && rng() < 0.5 ? 'B' : 'A';
    }

    if (assignTo === 'A') {
      teamA.push(player.id);
      sumA += r;
    } else {
      teamB.push(player.id);
      sumB += r;
    }
  }

  return {
    teamA,
    teamB,
    stats: summarizeSplit(players, teamA, teamB),
  };
}

export function movePlayerBetweenTeams(assignment, playerId, target) {
  const nextA = assignment.teamA.filter((id) => id !== playerId);
  const nextB = assignment.teamB.filter((id) => id !== playerId);

  if (target === 'A') nextA.push(playerId);
  else if (target === 'B') nextB.push(playerId);

  return { teamA: nextA, teamB: nextB };
}

export function reconcileAssignment(players, assignment) {
  const presentIds = new Set(players.filter((p) => p.present).map((p) => p.id));
  const seen = new Set();
  const teamA = [];
  const teamB = [];

  for (const id of assignment.teamA || []) {
    if (presentIds.has(id) && !seen.has(id)) {
      teamA.push(id);
      seen.add(id);
    }
  }
  for (const id of assignment.teamB || []) {
    if (presentIds.has(id) && !seen.has(id)) {
      teamB.push(id);
      seen.add(id);
    }
  }
  const unassigned = [...presentIds].filter((id) => !seen.has(id));
  return { teamA, teamB, unassigned };
}

export function summarizeSplit(players, teamAIds, teamBIds) {
  const byId = new Map(players.map((p) => [p.id, p]));
  const sum = (ids) => ids.reduce((acc, id) => acc + (Number(byId.get(id)?.rating) || 3), 0);
  const countA = teamAIds.length;
  const countB = teamBIds.length;
  const total = countA + countB;
  const ratingA = sum(teamAIds);
  const ratingB = sum(teamBIds);
  const isOddTotal = total % 2 === 1;
  const note =
    total === 0
      ? 'No players selected yet.'
      : countA !== countB
        ? isOddTotal
          ? `Odd count (${total}): ${countA} vs ${countB}. Rotate 1 player or add a libero if needed.`
          : `Uneven split (${total}): ${countA} vs ${countB}. Move a player or tap Auto-Balance for equal teams.`
        : `Even split (${total}): ${countA} vs ${countB}.`;
  return {
    countA,
    countB,
    total,
    ratingA,
    ratingB,
    ratingDiff: Math.abs(ratingA - ratingB),
    isOdd: isOddTotal,
    isUneven: countA !== countB,
    note,
  };
}

export function getPlayerNames(players, ids) {
  const byId = new Map(players.map((p) => [p.id, p.name]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}
