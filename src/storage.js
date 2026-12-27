/**
 * CourtVoice — Local Storage Persistence & Match History Export
 */

const KEYS = {
  STATE: 'courtvoice_match_state_v1',
  PLAYERS: 'courtvoice_players_v1',
  ASSIGNMENT: 'courtvoice_assignment_v1',
  SETTINGS: 'courtvoice_voice_settings_v1',
  RULES: 'courtvoice_rules_v1',
  HISTORY: 'courtvoice_match_history_v1',
  THEME: 'courtvoice_theme_v1',
  LAST_DAY: 'courtvoice_last_day_v1',
};

function safeRead(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function safeWrite(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export const storage = {
  getMatchState: () => safeRead(KEYS.STATE, null),
  setMatchState: (state) => safeWrite(KEYS.STATE, state),

  getPlayers: (fallback) => safeRead(KEYS.PLAYERS, fallback),
  setPlayers: (players) => safeWrite(KEYS.PLAYERS, players),

  getAssignment: (fallback) => safeRead(KEYS.ASSIGNMENT, fallback),
  setAssignment: (assignment) => safeWrite(KEYS.ASSIGNMENT, assignment),

  getVoiceSettings: (fallback) => ({ ...fallback, ...(safeRead(KEYS.SETTINGS, {}) || {}) }),
  setVoiceSettings: (settings) => safeWrite(KEYS.SETTINGS, settings),

  getRules: (fallback) => ({ ...fallback, ...(safeRead(KEYS.RULES, {}) || {}) }),
  setRules: (rules) => safeWrite(KEYS.RULES, rules),

  getHistory: () => safeRead(KEYS.HISTORY, []),
  addHistoryRecord: (record) => {
    const current = safeRead(KEYS.HISTORY, []);
    const filtered = current.filter((item) => item.id !== record.id);
    const updated = [record, ...filtered].slice(0, 100);
    safeWrite(KEYS.HISTORY, updated);
    return updated;
  },
  clearHistory: () => safeWrite(KEYS.HISTORY, []),
  deleteHistoryRecord: (id) => {
    const updated = safeRead(KEYS.HISTORY, []).filter((r) => r.id !== id);
    safeWrite(KEYS.HISTORY, updated);
    return updated;
  },

  getTheme: () => {
    try {
      return localStorage.getItem(KEYS.THEME) || 'dark';
    } catch {
      return 'dark';
    }
  },
  setTheme: (theme) => {
    try {
      localStorage.setItem(KEYS.THEME, theme);
    } catch {
      // ignore storage errors
    }
  },

  getTodayKey: () => new Date().toISOString().slice(0, 10),
  getLastDay: () => {
    try {
      return localStorage.getItem(KEYS.LAST_DAY) || '';
    } catch {
      return '';
    }
  },
  setLastDay: (day) => {
    try {
      localStorage.setItem(KEYS.LAST_DAY, day);
    } catch {
      // ignore
    }
  },
};

export function historyToCsv(records) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = ['Date', 'Team A', 'Team B', 'Sets A', 'Sets B', 'Winner', 'Set Scores', 'Players A', 'Players B'];
  const rows = records.map((r) => [
    r.completedAt || r.createdAt,
    r.teamA,
    r.teamB,
    r.setsWon?.A ?? 0,
    r.setsWon?.B ?? 0,
    r.winnerName || '',
    (r.completedSets || []).map((s) => `${s.A}-${s.B}`).join(' | '),
    (r.playersA || []).join(', '),
    (r.playersB || []).join(', '),
  ].map(esc).join(','));
  return [headers.join(','), ...rows].join('\n');
}
