/**
 * CourtVoice — Main Application Controller
 */

import {
  DEFAULT_RULES,
  createMatch,
  getSetTarget,
  setsToWin,
  getScoreSituation,
  scorePoint,
  startNextSet,
  undoLastPoint,
  updateTeamName,
  updateMatchRules,
  toggleServe,
  toggleSides,
  normalizeRules,
} from './scoring.js';
import {
  DEFAULT_PLAYERS,
  createPlayer,
  balanceTeams,
  movePlayerBetweenTeams,
  reconcileAssignment,
  summarizeSplit,
  getPlayerNames,
} from './teams.js';
import {
  DEFAULT_VOICE_SETTINGS,
  parseVoiceCommand,
  formatAnnouncement,
} from './command-parser.js';
import { audioFeedback } from './audio.js';
import {
  VoiceEngine,
  MIC_STATUS,
  SPEECH_STATUS,
  getDiagnostics,
} from './voice-engine.js';
import { storage, historyToCsv } from './storage.js';

// ============================================================================
// App State
// ============================================================================
let rules = normalizeRules(storage.getRules(DEFAULT_RULES));
let voiceSettings = storage.getVoiceSettings(DEFAULT_VOICE_SETTINGS);
let players = storage.getPlayers(DEFAULT_PLAYERS);
if (!Array.isArray(players) || players.length === 0) players = [...DEFAULT_PLAYERS];

let assignment = storage.getAssignment(null);
if (!assignment || (!Array.isArray(assignment.teamA) && !Array.isArray(assignment.teamB))) {
  const initial = balanceTeams(players);
  assignment = { teamA: initial.teamA, teamB: initial.teamB };
  storage.setAssignment(assignment);
}

let matchState = storage.getMatchState();
if (!matchState || !matchState.teams) {
  matchState = createMatch({
    teamAName: 'Warriors',
    teamBName: 'Eagles',
    rules,
    roster: {
      teamA: getPlayerNames(players, assignment.teamA),
      teamB: getPlayerNames(players, assignment.teamB),
    },
  });
  storage.setMatchState(matchState);
}

let historyRecords = storage.getHistory();
let voiceLog = [];
let lastScoreAt = 0;
let lastUndoAt = 0;
let toastTimer = null;
let editingTeamSide = null;
let wakeLockSentinel = null;
let wakeLockWanted = false;
let deferredInstallPrompt = null;
let lastScorePulse = { A: 0, B: 0 };

// ============================================================================
// DOM Helpers
// ============================================================================
const $ = (id) => document.getElementById(id);

function showToast(msg, duration = 2600) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (typeof child === 'string') node.appendChild(document.createTextNode(child));
    else if (child) node.appendChild(child);
  }
  return node;
}

// ============================================================================
// Voice Engine Initialization (Separate Mic Permission & Speech Engine)
// ============================================================================
const voiceEngine = new VoiceEngine({
  onMicState: (info) => renderMicStatus(info),
  onSpeechState: (info) => renderSpeechStatus(info),
  onInterim: (text) => {
    const line = $('sb-interim-text');
    if (!line) return;
    if (text) {
      line.textContent = `Hearing: “${text}”…`;
      line.classList.remove('hidden');
    } else {
      line.classList.add('hidden');
      line.textContent = '';
    }
  },
  onAudioLevel: ({ level, active }) => {
    const fill = $('mic-level-fill');
    const lbl = $('mic-level-label');
    if (fill) fill.style.width = `${active ? level : 0}%`;
    if (lbl) lbl.textContent = active ? `${level}%` : '0%';
  },
  onResult: ({ transcript, confidence, isPausedForTTS }) => {
    handleIncomingVoiceTranscript(transcript, {
      confidence,
      isSpeaking: Boolean(isPausedForTTS || audioFeedback.isSpeaking),
      source: 'voice',
    });
  },
});

voiceEngine.setLanguage(voiceSettings.language);

audioFeedback.onSpeakingChange = (speaking, echoGuardMs) => {
  voiceEngine.setPausedForTTS(speaking, echoGuardMs ?? voiceSettings.echoGuardMs);
};

// ============================================================================
// Core Voice Command Execution Pipeline
// ============================================================================
function handleIncomingVoiceTranscript(transcript, { confidence = null, isSpeaking = false, source = 'voice' } = {}) {
  const result = parseVoiceCommand(transcript, {
    teams: matchState.teams,
    settings: voiceSettings,
    confidence,
    now: Date.now(),
    lastScoreAt,
    lastUndoAt,
    isSpeaking,
    matchCompleted: matchState.status === 'completed',
  });

  const entry = {
    at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    transcript: transcript || '(empty)',
    confidence,
    status: result.status,
    reason: result.reason,
    action: result.action,
    source,
  };
  voiceLog = [entry, ...voiceLog].slice(0, 40);
  renderVoiceLog();

  // Update "Last Voice Command" readout on scoreboard
  const cmdTextEl = $('sb-last-cmd-text');
  const cmdBadgeEl = $('sb-last-cmd-badge');
  const confLabel = confidence && confidence > 0 ? ` (${Math.round(confidence * 100)}%)` : '';
  if (cmdTextEl) cmdTextEl.textContent = `“${transcript}”${confLabel} — ${result.reason}`;
  if (cmdBadgeEl) {
    cmdBadgeEl.textContent = result.status.replace('IGNORED_', 'IGNORED: ').replaceAll('_', ' ');
    cmdBadgeEl.className = 'cmd-badge';
    if (result.action === 'score' || result.action === 'show_score') cmdBadgeEl.classList.add('ok');
    else if (result.action === 'undo') cmdBadgeEl.classList.add('warn');
    else if (result.status !== 'IGNORED_DUPLICATE') cmdBadgeEl.classList.add('danger');
  }

  if (result.action === 'score') {
    lastScoreAt = Date.now();
    applyScore(result.team, source, transcript);
    return result;
  }

  if (result.action === 'undo') {
    lastUndoAt = Date.now();
    applyUndo(source);
    return result;
  }

  if (result.action === 'show_score') {
    const spoken = formatAnnouncement({ type: 'show_score' }, matchState, voiceSettings.language);
    audioFeedback.playChime('listening_on', voiceSettings.playSounds);
    showToast(spoken, 3200);
    audioFeedback.speak(spoken, {
      language: voiceSettings.language,
      rate: voiceSettings.speechRate,
      enabled: voiceSettings.announceScore,
      echoGuardMs: voiceSettings.echoGuardMs,
    });
    return result;
  }

  // Ignored — gentle feedback, NEVER modify score
  if (result.status !== 'IGNORED_EMPTY' && result.status !== 'IGNORED_TTS_ACTIVE') {
    audioFeedback.playChime('ignored', voiceSettings.playSounds);
    if (source === 'simulator') {
      showToast(`Not scored: ${result.reason}`, 2800);
    }
  }
  return result;
}

// ============================================================================
// Scoring Actions
// ============================================================================
function persistMatch() {
  storage.setMatchState(matchState);
  storage.setLastDay(storage.getTodayKey());
}

function archiveIfCompleted() {
  if (matchState.status === 'completed' && matchState.winner) {
    const record = {
      id: matchState.id,
      createdAt: matchState.createdAt,
      completedAt: matchState.completedAt || new Date().toISOString(),
      teamA: matchState.teams.A.name,
      teamB: matchState.teams.B.name,
      setsWon: { ...matchState.setsWon },
      completedSets: matchState.completedSets.map((s) => ({ ...s })),
      winner: matchState.winner,
      winnerName: matchState.teams[matchState.winner].name,
      playersA: [...(matchState.roster?.teamA || [])],
      playersB: [...(matchState.roster?.teamB || [])],
    };
    historyRecords = storage.addHistoryRecord(record);
    renderHistory();
  }
}

function flashTeamCard(team) {
  const card = $(team === 'A' ? 'card-team-a' : 'card-team-b');
  const digit = $(team === 'A' ? 'sb-score-a' : 'sb-score-b');
  if (card) {
    card.classList.remove('score-flash');
    void card.offsetWidth;
    card.classList.add('score-flash');
  }
  if (digit) {
    digit.classList.remove('bump');
    void digit.offsetWidth;
    digit.classList.add('bump');
  }
}

function applyScore(team, source = 'manual', transcript = '') {
  audioFeedback.unlock();
  const { state: next, event } = scorePoint(matchState, team, source, transcript);
  if (event.type === 'ignored_match_over') {
    showToast('Match complete! Start a New Match to keep scoring.');
    return;
  }

  matchState = next;
  lastScorePulse[team] = Date.now();
  persistMatch();
  renderScoreboard();
  flashTeamCard(team);

  const spoken = formatAnnouncement(event, matchState, voiceSettings.language);
  if (event.type === 'match_won') {
    audioFeedback.playChime('match_won', voiceSettings.playSounds);
    showToast(`🏆 ${matchState.teams[event.winner].name} wins the match!`, 4500);
    archiveIfCompleted();
    // Stop listening cleanly after match ends if preferred? Keep active so "Show score" / "Undo" still works!
  } else if (event.type === 'set_won') {
    audioFeedback.playChime('set_won', voiceSettings.playSounds);
    showToast(`Set ${event.setNumber}: ${matchState.teams[event.winner].name} (${event.setScore.A}–${event.setScore.B})`, 3600);
  } else {
    audioFeedback.playChime('point', voiceSettings.playSounds);
    const prefix = source === 'voice' || source === 'simulator' ? '🎙 ' : '';
    showToast(`${prefix}${matchState.teams[team].name} +1 (${matchState.scores.A}–${matchState.scores.B})`, 1900);
  }

  if (voiceSettings.announceScore && spoken) {
    audioFeedback.speak(spoken, {
      language: voiceSettings.language,
      rate: voiceSettings.speechRate,
      enabled: true,
      echoGuardMs: voiceSettings.echoGuardMs,
    });
  }
}

function applyUndo(source = 'manual') {
  audioFeedback.unlock();
  const { state: next, event } = undoLastPoint(matchState);
  if (event.type === 'nothing_to_undo') {
    showToast('Nothing to undo.');
    return;
  }
  matchState = next;
  persistMatch();
  renderScoreboard();
  audioFeedback.playChime('undo', voiceSettings.playSounds);

  const spoken = formatAnnouncement(event, matchState, voiceSettings.language);
  showToast(`↩ Undid last point (${matchState.scores.A}–${matchState.scores.B})`, 2200);

  if (source !== 'manual' || voiceSettings.announceScore) {
    audioFeedback.speak(spoken, {
      language: voiceSettings.language,
      rate: voiceSettings.speechRate,
      enabled: voiceSettings.announceScore,
      echoGuardMs: voiceSettings.echoGuardMs,
    });
  }
}

function startFreshMatch({ swapSides = false, reshuffle = false } = {}) {
  archiveIfCompleted();
  if (reshuffle) {
    const res = balanceTeams(players, { shuffle: true });
    assignment = { teamA: res.teamA, teamB: res.teamB };
    storage.setAssignment(assignment);
  }
  const nameA = swapSides ? matchState.teams.B.name : matchState.teams.A.name;
  const aliasA = swapSides ? matchState.teams.B.alias : matchState.teams.A.alias;
  const nameB = swapSides ? matchState.teams.A.name : matchState.teams.B.name;
  const aliasB = swapSides ? matchState.teams.A.alias : matchState.teams.B.alias;

  const rosterAIds = swapSides ? assignment.teamB : assignment.teamA;
  const rosterBIds = swapSides ? assignment.teamA : assignment.teamB;
  if (swapSides) {
    assignment = { teamA: [...rosterAIds], teamB: [...rosterBIds] };
    storage.setAssignment(assignment);
  }

  matchState = createMatch({
    teamAName: nameA,
    teamBName: nameB,
    teamAAlias: aliasA,
    teamBAlias: aliasB,
    rules,
    roster: {
      teamA: getPlayerNames(players, assignment.teamA),
      teamB: getPlayerNames(players, assignment.teamB),
    },
  });
  persistMatch();
  renderAll();
  showToast(reshuffle ? 'Shuffled teams — fresh match ready!' : 'New match ready (0–0)!', 2400);
}

function resetCurrentMatchScores() {
  matchState = createMatch({
    teamAName: matchState.teams.A.name,
    teamBName: matchState.teams.B.name,
    teamAAlias: matchState.teams.A.alias,
    teamBAlias: matchState.teams.B.alias,
    rules,
    roster: {
      teamA: getPlayerNames(players, assignment.teamA),
      teamB: getPlayerNames(players, assignment.teamB),
    },
  });
  persistMatch();
  renderScoreboard();
  audioFeedback.playChime('undo', voiceSettings.playSounds);
  showToast('Match reset to 0–0.');
}

// ============================================================================
// Rendering Functions
// ============================================================================
function renderScoreboard() {
  const s = matchState;
  const target = getSetTarget(s.currentSet, s.rules);
  const needed = setsToWin(s.rules);
  const situation = getScoreSituation(s);

  $('sb-set-label').textContent = `SET ${s.currentSet} / ${s.rules.bestOf}`;
  $('sb-rule-chip').textContent = `TO ${target} • WIN BY ${s.rules.winBy}${s.rules.pointCap ? ` • CAP ${s.rules.pointCap}` : ''}`;

  const sitChip = $('sb-situation-chip');
  sitChip.className = 'situation-chip hidden';
  if (situation.type === 'match_point') {
    sitChip.textContent = `MATCH POINT: ${s.teams[situation.team].name}`;
    sitChip.className = 'situation-chip match-point';
  } else if (situation.type === 'set_point') {
    sitChip.textContent = `SET POINT: ${s.teams[situation.team].name}`;
    sitChip.className = 'situation-chip';
  } else if (situation.type === 'deuce') {
    sitChip.textContent = 'DEUCE — WIN BY 2';
    sitChip.className = 'situation-chip';
  }

  $('chip-lang-display').textContent = voiceSettings.language.toUpperCase();

  // Team names & scores
  $('sb-name-a').textContent = s.teams.A.name;
  $('sb-name-b').textContent = s.teams.B.name;
  $('btn-plus-label-a').textContent = s.teams.A.name;
  $('btn-plus-label-b').textContent = s.teams.B.name;
  $('sb-score-a').textContent = String(s.scores.A);
  $('sb-score-b').textContent = String(s.scores.B);
  $('sb-sets-count-a').textContent = String(s.setsWon.A);
  $('sb-sets-count-b').textContent = String(s.setsWon.B);

  // Set dots
  for (const side of ['A', 'B']) {
    const wrap = $(side === 'A' ? 'sb-sets-dots-a' : 'sb-sets-dots-b');
    wrap.replaceChildren();
    for (let i = 0; i < needed; i++) {
      wrap.appendChild(el('span', { className: `set-dot${i < s.setsWon[side] ? ' filled' : ''}` }));
    }
  }

  // Serving & Winner highlight
  const isDone = s.status === 'completed';
  $('btn-serve-a').classList.toggle('serving', !isDone && s.serving === 'A');
  $('btn-serve-b').classList.toggle('serving', !isDone && s.serving === 'B');
  $('btn-serve-a').textContent = s.serving === 'A' ? '● Serving' : '○ Serve';
  $('btn-serve-b').textContent = s.serving === 'B' ? '● Serving' : '○ Serve';
  $('card-team-a').classList.toggle('winner-card', isDone && s.winner === 'A');
  $('card-team-b').classList.toggle('winner-card', isDone && s.winner === 'B');
  $('sb-grid').classList.toggle('swapped', Boolean(s.sidesSwapped));

  // Disable +1 when match completed
  $('btn-plus-a').disabled = isDone;
  $('btn-plus-b').disabled = isDone;
  $('tap-score-a').disabled = isDone;
  $('tap-score-b').disabled = isDone;

  // Completed sets strip
  const setsStrip = $('sb-completed-sets');
  setsStrip.replaceChildren();
  if (s.completedSets.length > 0) {
    setsStrip.classList.remove('hidden');
    for (const cs of s.completedSets) {
      setsStrip.appendChild(
        el('span', {
          className: `set-pill ${cs.winner === 'A' ? 'won-a' : 'won-b'}`,
          text: `Set ${cs.setNumber}: ${s.teams.A.name} ${cs.A}–${cs.B} ${s.teams.B.name}`,
        }),
      );
    }
  } else {
    setsStrip.classList.add('hidden');
  }

  // Set break card (when autoAdvanceSet is false)
  const breakBanner = $('sb-set-break');
  if (s.status === 'set_break' && s.pendingNextSet) {
    const lastSet = s.completedSets[s.completedSets.length - 1];
    $('sb-set-break-title').textContent = `Set ${lastSet.setNumber} Winner: ${s.teams[lastSet.winner].name} (${lastSet.A}–${lastSet.B})`;
    $('sb-set-break-sub').textContent = s.rules.announceSideSwitch
      ? 'Switch court sides, then tap Start Next Set.'
      : 'Tap Start Next Set to continue.';
    breakBanner.classList.remove('hidden');
  } else {
    breakBanner.classList.add('hidden');
  }

  // Match complete banner
  const mc = $('sb-match-complete');
  if (isDone && s.winner) {
    $('sb-winner-headline').textContent = `🏆 ${s.teams[s.winner].name} Win!`;
    const breakdown = s.completedSets.map((cs) => `${cs.A}–${cs.B}`).join(', ');
    $('sb-winner-summary').textContent = `Final sets: ${s.setsWon.A} – ${s.setsWon.B} (${breakdown})`;
    mc.classList.remove('hidden');
  } else {
    mc.classList.add('hidden');
  }

  // Undo button label
  const undoBtn = $('btn-undo');
  undoBtn.disabled = !s.history || s.history.length === 0;
  const lastLog = s.eventLog?.[s.eventLog.length - 1];
  if (lastLog && s.teams[lastLog.team]) {
    const scoreTxt = lastLog.scoreAfter ? ` (${lastLog.scoreAfter.A}–${lastLog.scoreAfter.B})` : '';
    undoBtn.textContent = `↩ Undo: ${s.teams[lastLog.team].name} +1${scoreTxt}`;
  } else {
    undoBtn.textContent = '↩ Undo Last Point';
  }
}

function renderMicStatus({ status, message }) {
  const dot = $('dot-mic');
  const txt = $('txt-mic-chip');
  const dDot = $('diag-dot-mic');
  const dVal = $('diag-val-mic');
  const dSub = $('diag-sub-mic');
  const helpBox = $('mic-denied-help');

  let cls = '';
  let short = 'Untested';
  let long = 'Not tested yet';

  if (status === MIC_STATUS.GRANTED) {
    cls = 'ok';
    short = 'Allowed';
    long = 'Permission Granted';
  } else if (status === MIC_STATUS.TESTING) {
    cls = 'pulse';
    short = 'Testing...';
    long = 'Testing Microphone';
  } else if (status === MIC_STATUS.DENIED) {
    cls = 'danger';
    short = 'Blocked';
    long = 'Permission Denied';
  } else if (status === MIC_STATUS.INSECURE) {
    cls = 'danger';
    short = 'Need HTTPS';
    long = 'Blocked (HTTP)';
  } else if (status === MIC_STATUS.NOT_FOUND) {
    cls = 'danger';
    short = 'No Mic';
    long = 'No Mic Device';
  } else if (status === MIC_STATUS.UNSUPPORTED || status === MIC_STATUS.ERROR) {
    cls = 'warn';
    short = 'Error';
    long = status === MIC_STATUS.UNSUPPORTED ? 'Unsupported' : 'Error';
  }

  if (dot) dot.className = `dot ${cls}`;
  if (txt) txt.textContent = `Mic: ${short}`;
  if (dDot) dDot.className = `dot ${cls}`;
  if (dVal) dVal.textContent = long;
  if (dSub) dSub.textContent = message || '';
  if (helpBox) {
    helpBox.classList.toggle('hidden', status !== MIC_STATUS.DENIED && status !== MIC_STATUS.INSECURE);
  }
}

function renderSpeechStatus({ status, message, isListening }) {
  const dot = $('dot-speech');
  const txt = $('txt-speech-chip');
  const dDot = $('diag-dot-speech');
  const dVal = $('diag-val-speech');
  const dSub = $('diag-sub-speech');
  const btn = $('btn-toggle-listen');
  const btnText = $('listen-btn-text');
  const btn2 = $('btn-voice-listen-2');

  let cls = '';
  let short = 'Off';
  let long = 'Ready (Idle)';

  if (status === SPEECH_STATUS.LISTENING) {
    cls = 'pulse';
    short = 'Listening';
    long = 'Listening Live';
  } else if (status === SPEECH_STATUS.PAUSED_TTS) {
    cls = 'warn';
    short = 'Speaking';
    long = 'Echo Guard (TTS)';
  } else if (status === SPEECH_STATUS.STARTING || status === SPEECH_STATUS.RECONNECTING) {
    cls = 'warn';
    short = 'Connecting';
    long = status === SPEECH_STATUS.RECONNECTING ? 'Reconnecting...' : 'Starting...';
  } else if (status === SPEECH_STATUS.UNSUPPORTED) {
    cls = 'danger';
    short = 'Unsupported';
    long = 'Unsupported Browser';
  } else if (status === SPEECH_STATUS.ERROR) {
    cls = 'danger';
    short = 'Error';
    long = 'Stopped / Error';
  }

  if (dot) dot.className = `dot ${cls}`;
  if (txt) txt.textContent = `Voice: ${short}`;
  if (dDot) dDot.className = `dot ${cls}`;
  if (dVal) dVal.textContent = long;
  if (dSub) dSub.textContent = message || '';

  const active = Boolean(isListening);
  if (btn) btn.classList.toggle('listening', active);
  if (btnText) btnText.textContent = active ? 'Stop Voice Listening' : 'Start Voice Listening';
  if (btn2) {
    btn2.textContent = active ? '⏹ Stop Listening' : '🎙 Start Listening';
    btn2.classList.toggle('btn-danger-solid', active);
  }
}

function renderDiagnostics() {
  const diag = getDiagnostics();
  const tts = audioFeedback.getSpeechSupportInfo(voiceSettings.language);

  $('insecure-banner').classList.toggle('hidden', diag.isSecure);

  // HTTPS card
  $('diag-dot-https').className = `dot ${diag.isSecure ? 'ok' : 'danger'}`;
  $('diag-val-https').textContent = diag.isSecure ? 'Secure Context OK' : 'Insecure Origin';
  $('diag-sub-https').textContent = diag.isSecure
    ? `Origin: ${diag.origin}`
    : `Current protocol (${diag.protocol}) blocks mic on Android Chrome.`;

  // Browser / Network / TTS card
  const envOk = diag.isOnline && tts.supported;
  $('diag-dot-env').className = `dot ${envOk ? 'ok' : 'warn'}`;
  $('diag-val-env').textContent = `${diag.browserLabel} • ${diag.isOnline ? 'Online' : 'Offline'}`;
  $('diag-sub-env').textContent = tts.supported
    ? `Speaker voice: ${tts.voiceName}`
    : 'Speech synthesis unavailable on this browser.';

  // Refresh mic/speech readouts too
  renderMicStatus({ status: voiceEngine.micStatus, message: voiceEngine.micMessage });
  renderSpeechStatus({
    status: voiceEngine.speechStatus,
    message: voiceEngine.speechMessage,
    isListening: voiceEngine.userWantsListening,
  });
}

function renderTeamsView() {
  const aName = matchState.teams.A.name;
  const bName = matchState.teams.B.name;

  $('input-team-a-name').value = aName;
  $('input-team-b-name').value = bName;
  $('input-team-a-alias').value = matchState.teams.A.alias || '';
  $('input-team-b-alias').value = matchState.teams.B.alias || '';
  $('split-title-a').textContent = aName;
  $('split-title-b').textContent = bName;

  const presentCount = players.filter((p) => p.present).length;
  $('attendance-count').textContent = String(presentCount);

  // Attendance roster pool
  const grid = $('roster-grid');
  grid.replaceChildren();
  for (const p of players) {
    const chk = el('input', { type: 'checkbox', ...(p.present ? { checked: 'checked' } : {}) });
    chk.addEventListener('change', () => {
      p.present = chk.checked;
      storage.setPlayers(players);
      const rec = reconcileAssignment(players, assignment);
      assignment = { teamA: rec.teamA, teamB: rec.teamB };
      storage.setAssignment(assignment);
      renderTeamsView();
    });

    const ratingSel = el('select', { className: 'rating-select', 'aria-label': `${p.name} skill rating` }, [1, 2, 3, 4, 5].map((n) => {
      const opt = el('option', { value: String(n), text: `${n}★` });
      if (Number(p.rating) === n) opt.selected = true;
      return opt;
    }));
    ratingSel.addEventListener('change', () => {
      p.rating = Number(ratingSel.value);
      storage.setPlayers(players);
      renderTeamsView();
    });

    const delBtn = el('button', {
      className: 'btn btn-sm',
      style: 'padding:2px 6px;min-height:26px;font-size:0.74rem;',
      title: `Remove ${p.name}`,
      text: '✕',
      onClick: () => {
        players = players.filter((x) => x.id !== p.id);
        storage.setPlayers(players);
        const rec = reconcileAssignment(players, assignment);
        assignment = { teamA: rec.teamA, teamB: rec.teamB };
        storage.setAssignment(assignment);
        syncRosterToMatch();
        renderTeamsView();
      },
    });

    const row = el('div', { className: `player-row${p.present ? ' present' : ''}` }, [
      el('label', { className: 'player-check' }, [
        chk,
        el('span', { className: 'player-name', text: p.name }),
      ]),
      el('div', { className: 'player-meta' }, [ratingSel, delBtn]),
    ]);
    grid.appendChild(row);
  }

  // Reconciled team lists
  const rec = reconcileAssignment(players, assignment);
  const byId = new Map(players.map((p) => [p.id, p]));
  const stats = summarizeSplit(players, rec.teamA, rec.teamB);

  $('split-summary-note').textContent = `${stats.note} Skill total: ${stats.ratingA} vs ${stats.ratingB} (diff ${stats.ratingDiff}).`;
  $('split-stats-a').textContent = `${stats.countA} players • ${stats.ratingA}★`;
  $('split-stats-b').textContent = `${stats.countB} players • ${stats.ratingB}★`;

  const renderAssignedList = (containerId, ids, currentSide) => {
    const wrap = $(containerId);
    wrap.replaceChildren();
    if (ids.length === 0) {
      wrap.appendChild(el('p', { className: 'card-desc', text: 'No players assigned yet.' }));
      return;
    }
    for (const id of ids) {
      const p = byId.get(id);
      if (!p) continue;
      const otherSide = currentSide === 'A' ? 'B' : 'A';
      const otherName = otherSide === 'A' ? aName : bName;
      wrap.appendChild(
        el('div', { className: 'assigned-player' }, [
          el('span', { text: `${p.name} (${p.rating}★)` }),
          el('div', { style: 'display:flex;gap:4px;' }, [
            el('button', {
              className: 'btn btn-sm',
              title: `Move ${p.name} to ${otherName}`,
              text: currentSide === 'A' ? '→' : '←',
              onClick: () => {
                assignment = movePlayerBetweenTeams(rec, id, otherSide);
                storage.setAssignment(assignment);
                syncRosterToMatch();
                renderTeamsView();
              },
            }),
            el('button', {
              className: 'btn btn-sm',
              title: `Move ${p.name} to bench`,
              text: '⤓',
              onClick: () => {
                assignment = movePlayerBetweenTeams(rec, id, 'none');
                storage.setAssignment(assignment);
                syncRosterToMatch();
                renderTeamsView();
              },
            }),
          ]),
        ]),
      );
    }
  };

  renderAssignedList('split-list-a', rec.teamA, 'A');
  renderAssignedList('split-list-b', rec.teamB, 'B');

  const unWrap = $('unassigned-wrap');
  const unList = $('split-list-unassigned');
  unList.replaceChildren();
  if (rec.unassigned.length > 0) {
    unWrap.classList.remove('hidden');
    for (const id of rec.unassigned) {
      const p = byId.get(id);
      if (!p) continue;
      unList.appendChild(
        el('div', { className: 'cmd-chip', style: 'display:inline-flex;align-items:center;gap:6px;' }, [
          el('span', { text: p.name }),
          el('button', {
            className: 'btn btn-sm',
            style: 'min-height:24px;padding:2px 6px;font-size:0.72rem;',
            text: `→ ${aName}`,
            onClick: () => {
              assignment = movePlayerBetweenTeams(rec, id, 'A');
              storage.setAssignment(assignment);
              syncRosterToMatch();
              renderTeamsView();
            },
          }),
          el('button', {
            className: 'btn btn-sm',
            style: 'min-height:24px;padding:2px 6px;font-size:0.72rem;',
            text: `→ ${bName}`,
            onClick: () => {
              assignment = movePlayerBetweenTeams(rec, id, 'B');
              storage.setAssignment(assignment);
              syncRosterToMatch();
              renderTeamsView();
            },
          }),
        ]),
      );
    }
  } else {
    unWrap.classList.add('hidden');
  }
}

function syncRosterToMatch() {
  matchState = {
    ...matchState,
    roster: {
      teamA: getPlayerNames(players, assignment.teamA),
      teamB: getPlayerNames(players, assignment.teamB),
    },
  };
  persistMatch();
}

function renderVoiceSettings() {
  $('voice-lang-select').value = voiceSettings.language;
  $('quick-lang-select').value = voiceSettings.language;
  $('voice-confidence').value = String(Math.round(voiceSettings.confidenceThreshold * 100));
  $('voice-confidence-val').textContent = `${Math.round(voiceSettings.confidenceThreshold * 100)}%`;
  $('voice-cooldown').value = String(voiceSettings.cooldownMs);
  $('voice-cooldown-val').textContent = `${(voiceSettings.cooldownMs / 1000).toFixed(2).replace(/\.00$/, '.0')}s`;
  $('voice-rate').value = String(voiceSettings.speechRate);
  $('voice-rate-val').textContent = `${Number(voiceSettings.speechRate).toFixed(2).replace(/0$/, '')}x`;
  $('chk-require-action').checked = Boolean(voiceSettings.requireActionWord);
  $('chk-announce-score').checked = Boolean(voiceSettings.announceScore);
  $('chk-play-sounds').checked = Boolean(voiceSettings.playSounds);
  $('chk-strict-zero').checked = Boolean(voiceSettings.strictZeroConfidence);
  renderSampleCommands();
}

function renderSampleCommands() {
  const wrap = $('sample-command-chips');
  if (!wrap) return;
  wrap.replaceChildren();
  const a = matchState.teams.A.name;
  const b = matchState.teams.B.name;
  const samples = [
    `${a} point`,
    `${b} score`,
    'Undo',
    'Show score',
    `${a} पॉइंट`,
    `${b} अंक`,
    'वापस',
    'स्कोर बताओ',
    `${a} गुण`,
    `${b} पॉईंट`,
    'मागे',
    'स्कोर सांगा',
    `${a} great serve!`, // noise test — should be ignored!
  ];
  for (const phrase of samples) {
    wrap.appendChild(
      el('button', {
        className: 'cmd-chip',
        text: `“${phrase}”`,
        onClick: () => {
          $('sim-input').value = phrase;
          const conf = Number($('sim-conf').value);
          handleIncomingVoiceTranscript(phrase, { confidence: conf, source: 'simulator' });
        },
      }),
    );
  }
}

function renderVoiceLog() {
  const wrap = $('voice-log-list');
  if (!wrap) return;
  wrap.replaceChildren();
  if (voiceLog.length === 0) {
    wrap.appendChild(el('p', { className: 'card-desc', text: 'No voice commands heard yet.' }));
    return;
  }
  for (const item of voiceLog) {
    const badgeCls =
      item.action === 'score' || item.action === 'show_score'
        ? 'ok'
        : item.action === 'undo'
          ? 'warn'
          : 'danger';
    const confStr = item.confidence && item.confidence > 0 ? ` · ${Math.round(item.confidence * 100)}%` : '';
    wrap.appendChild(
      el('div', { className: 'log-item' }, [
        el('div', { className: 'log-item-main' }, [
          el('span', { text: `${item.source === 'simulator' ? '[SIM] ' : ''}“${item.transcript}”` }),
          el('span', { className: 'log-item-reason', text: `${item.at}${confStr} — ${item.reason}` }),
        ]),
        el('span', { className: `cmd-badge ${badgeCls}`, text: item.status.replace('IGNORED_', 'SKIP: ') }),
      ]),
    );
  }
}

function renderRulesForm() {
  const r = matchState.rules;
  $('rule-best-of').value = String(r.bestOf);
  $('rule-win-by').value = String(r.winBy);
  $('rule-regular-pts').value = String(r.regularSetPoints);
  $('rule-deciding-pts').value = String(r.decidingSetPoints);
  $('rule-point-cap').value = String(r.pointCap || 0);
  $('chk-auto-advance').checked = r.autoAdvanceSet !== false;
  $('chk-side-switch').checked = r.announceSideSwitch !== false;
}

function renderHistory() {
  const wrap = $('history-list');
  wrap.replaceChildren();
  if (!historyRecords.length) {
    wrap.appendChild(el('p', { className: 'card-desc', text: 'No completed matches yet. Finished matches are archived automatically.' }));
    return;
  }
  for (const rec of historyRecords) {
    const dt = new Date(rec.completedAt || rec.createdAt);
    const dateText = Number.isNaN(dt.getTime())
      ? ''
      : dt.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    const setsText = (rec.completedSets || []).map((s) => `${s.A}–${s.B}`).join('  |  ');
    const playersLine =
      rec.playersA?.length || rec.playersB?.length
        ? `${rec.teamA}: ${(rec.playersA || []).join(', ')}  •  ${rec.teamB}: ${(rec.playersB || []).join(', ')}`
        : '';

    wrap.appendChild(
      el('div', { className: 'history-card' }, [
        el('div', { className: 'history-top' }, [
          el('span', { className: 'history-score', text: `${rec.teamA} ${rec.setsWon?.A ?? 0} – ${rec.setsWon?.B ?? 0} ${rec.teamB}` }),
          el('div', { style: 'display:flex;align-items:center;gap:6px;' }, [
            el('span', { className: 'cmd-badge ok', text: `🏆 ${rec.winnerName || ''}` }),
            el('button', {
              className: 'btn btn-sm',
              text: '🗑',
              title: 'Delete record',
              onClick: () => {
                historyRecords = storage.deleteHistoryRecord(rec.id);
                renderHistory();
              },
            }),
          ]),
        ]),
        el('div', { className: 'log-item-reason', text: `${dateText} · Sets: ${setsText}` }),
        playersLine ? el('div', { className: 'log-item-reason', text: playersLine }) : null,
      ]),
    );
  }
}

function renderAll() {
  renderScoreboard();
  renderTeamsView();
  renderVoiceSettings();
  renderDiagnostics();
  renderVoiceLog();
  renderRulesForm();
  renderHistory();
}

// ============================================================================
// Navigation, Theme, Fullscreen & Wake Lock
// ============================================================================
function switchTab(tab) {
  document.querySelectorAll('.view-panel').forEach((p) => p.classList.remove('active'));
  $(`view-${tab}`)?.classList.add('active');
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'voice') renderDiagnostics();
  if (tab === 'teams') renderTeamsView();
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  storage.setTheme(theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#eef2f6' : '#08101c');
}

function renderWakeLockUI(active, text) {
  const btn = $('btn-wakelock');
  const dot = $('dot-awake');
  const lbl = $('txt-awake-chip');
  btn?.classList.toggle('active-toggle', active);
  if (dot) dot.className = `dot ${active ? 'ok' : ''}`;
  if (lbl) lbl.textContent = `Awake: ${text}`;
}

async function requestWakeLock(quiet = false) {
  if (!('wakeLock' in navigator)) {
    renderWakeLockUI(false, 'N/A');
    if (!quiet) showToast('Screen Wake Lock is not supported on this browser.');
    return;
  }
  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakeLockWanted = true;
    renderWakeLockUI(true, 'ON');
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
      if (document.visibilityState === 'hidden') return;
      renderWakeLockUI(false, 'Off');
    });
    if (!quiet) showToast('Screen will stay awake during the match.');
  } catch {
    renderWakeLockUI(false, 'Off');
    if (!quiet) showToast('Could not activate Screen Awake (battery saver may block it).');
  }
}

async function toggleWakeLock() {
  if (wakeLockSentinel) {
    wakeLockWanted = false;
    try {
      await wakeLockSentinel.release();
    } catch {
      // ignore
    }
    wakeLockSentinel = null;
    renderWakeLockUI(false, 'Off');
    showToast('Screen Awake turned off.');
  } else {
    await requestWakeLock(false);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeLockWanted && !wakeLockSentinel) {
    requestWakeLock(true);
  }
});

async function toggleFullscreen() {
  const entering = !document.body.classList.contains('scoreboard-fullscreen');
  if (entering) {
    switchTab('scoreboard');
    document.body.classList.add('scoreboard-fullscreen');
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Pseudo-fullscreen CSS fallback stays active
    }
    if (!wakeLockSentinel) requestWakeLock(true);
  } else {
    document.body.classList.remove('scoreboard-fullscreen');
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  }
}

document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && document.body.classList.contains('scoreboard-fullscreen')) {
    document.body.classList.remove('scoreboard-fullscreen');
  }
});

// ============================================================================
// Team Editing Modal
// ============================================================================
function openEditTeamModal(side) {
  editingTeamSide = side;
  $('modal-edit-title').textContent = side === 'A' ? 'Edit Team 1 Name' : 'Edit Team 2 Name';
  $('modal-team-name').value = matchState.teams[side].name;
  $('modal-team-alias').value = matchState.teams[side].alias || '';
  $('modal-edit-team').classList.remove('hidden');
  setTimeout(() => $('modal-team-name').focus(), 40);
}

function closeEditTeamModal() {
  editingTeamSide = null;
  $('modal-edit-team').classList.add('hidden');
}

function saveTeamNamesBoth(nameA, aliasA, nameB, aliasB) {
  matchState = updateTeamName(matchState, 'A', nameA, aliasA);
  matchState = updateTeamName(matchState, 'B', nameB, aliasB);
  persistMatch();
  renderScoreboard();
  renderTeamsView();
  renderSampleCommands();
  showToast(`Teams updated: ${matchState.teams.A.name} vs ${matchState.teams.B.name}`);
}

// ============================================================================
// Download Helper
// ============================================================================
function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// Event Wiring
// ============================================================================
function bindEvents() {
  // Navigation
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll('[data-goto-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.gotoTab));
  });

  // Topbar controls
  $('btn-theme').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    applyTheme(next);
    showToast(next === 'light' ? 'Morning Daylight high-contrast mode' : 'Court Dark mode');
  });
  $('btn-wakelock').addEventListener('click', toggleWakeLock);
  $('btn-fullscreen').addEventListener('click', toggleFullscreen);
  $('btn-dismiss-insecure').addEventListener('click', () => $('insecure-banner').classList.add('hidden'));

  // PWA Install button
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $('btn-install-pwa').hidden = false;
  });
  $('btn-install-pwa').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $('btn-install-pwa').hidden = true;
  });

  // New Day morning banner
  const lastDay = storage.getLastDay();
  const today = storage.getTodayKey();
  const hasProgress = matchState.scores.A > 0 || matchState.scores.B > 0 || matchState.completedSets.length > 0;
  if (lastDay && lastDay !== today && hasProgress) {
    $('newday-banner').classList.remove('hidden');
  }
  $('btn-newday-start').addEventListener('click', () => {
    $('newday-banner').classList.add('hidden');
    startFreshMatch({ reshuffle: true });
    switchTab('teams');
  });
  $('btn-newday-dismiss').addEventListener('click', () => {
    $('newday-banner').classList.add('hidden');
    storage.setLastDay(today);
  });

  // Manual scoring backup controls
  $('btn-plus-a').addEventListener('click', () => applyScore('A', 'manual'));
  $('tap-score-a').addEventListener('click', () => applyScore('A', 'manual'));
  $('btn-plus-b').addEventListener('click', () => applyScore('B', 'manual'));
  $('tap-score-b').addEventListener('click', () => applyScore('B', 'manual'));
  $('btn-undo').addEventListener('click', () => applyUndo('manual'));

  $('btn-serve-a').addEventListener('click', () => {
    matchState = toggleServe(matchState);
    persistMatch();
    renderScoreboard();
  });
  $('btn-serve-b').addEventListener('click', () => {
    matchState = toggleServe(matchState);
    persistMatch();
    renderScoreboard();
  });
  $('btn-quick-swap').addEventListener('click', () => {
    matchState = toggleSides(matchState);
    persistMatch();
    renderScoreboard();
    showToast('Swapped left / right sides');
  });
  $('btn-quick-announce').addEventListener('click', () => {
    audioFeedback.unlock();
    const text = formatAnnouncement({ type: 'show_score' }, matchState, voiceSettings.language);
    showToast(text, 2800);
    audioFeedback.speak(text, {
      language: voiceSettings.language,
      rate: voiceSettings.speechRate,
      enabled: true,
      echoGuardMs: voiceSettings.echoGuardMs,
    });
  });

  $('btn-start-next-set').addEventListener('click', () => {
    matchState = startNextSet(matchState);
    persistMatch();
    renderScoreboard();
  });

  // Live team name editing modals
  $('btn-edit-name-a').addEventListener('click', () => openEditTeamModal('A'));
  $('btn-edit-name-b').addEventListener('click', () => openEditTeamModal('B'));
  $('modal-edit-cancel').addEventListener('click', closeEditTeamModal);
  $('modal-edit-save').addEventListener('click', () => {
    if (!editingTeamSide) return;
    const side = editingTeamSide;
    matchState = updateTeamName(
      matchState,
      side,
      $('modal-team-name').value,
      $('modal-team-alias').value,
    );
    persistMatch();
    closeEditTeamModal();
    renderScoreboard();
    renderTeamsView();
    renderSampleCommands();
    showToast(`Updated team name: ${matchState.teams[side].name}`);
  });
  $('modal-team-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('modal-edit-save').click();
  });

  // Reset confirmation modal
  $('btn-reset-match').addEventListener('click', () => $('modal-confirm-reset').classList.remove('hidden'));
  $('modal-reset-cancel').addEventListener('click', () => $('modal-confirm-reset').classList.add('hidden'));
  $('modal-reset-confirm').addEventListener('click', () => {
    $('modal-confirm-reset').classList.add('hidden');
    resetCurrentMatchScores();
  });

  // New match modal
  $('btn-new-match').addEventListener('click', () => $('modal-new-match').classList.remove('hidden'));
  $('modal-new-cancel').addEventListener('click', () => $('modal-new-match').classList.add('hidden'));
  $('btn-nm-same').addEventListener('click', () => {
    $('modal-new-match').classList.add('hidden');
    startFreshMatch({ swapSides: false, reshuffle: false });
  });
  $('btn-nm-swap').addEventListener('click', () => {
    $('modal-new-match').classList.add('hidden');
    startFreshMatch({ swapSides: true, reshuffle: false });
  });
  $('btn-nm-reshuffle').addEventListener('click', () => {
    $('modal-new-match').classList.add('hidden');
    startFreshMatch({ reshuffle: true });
    switchTab('teams');
  });

  $('btn-complete-rematch').addEventListener('click', () => startFreshMatch({ swapSides: false }));
  $('btn-complete-fresh').addEventListener('click', () => {
    startFreshMatch({ reshuffle: true });
    switchTab('teams');
  });

  // Voice listening toggle
  const toggleListening = () => {
    audioFeedback.unlock();
    if (voiceEngine.userWantsListening) {
      voiceEngine.stopListening();
      audioFeedback.playChime('listening_off', voiceSettings.playSounds);
    } else {
      const ok = voiceEngine.startListening();
      if (ok) {
        audioFeedback.playChime('listening_on', voiceSettings.playSounds);
        requestWakeLock(true);
      }
    }
  };
  $('btn-toggle-listen').addEventListener('click', toggleListening);
  $('btn-voice-listen-2').addEventListener('click', toggleListening);

  // Mic Permission Test & Speaker Test
  $('btn-test-mic').addEventListener('click', async () => {
    audioFeedback.unlock();
    const res = await voiceEngine.testMicrophone(5500);
    if (res.ok) showToast(`Microphone verified! Peak level ${res.peak}%`, 2800);
    else showToast('Microphone test failed — see instructions.', 3200);
  });
  $('btn-test-tts').addEventListener('click', () => {
    audioFeedback.unlock();
    const text = formatAnnouncement({ type: 'show_score' }, matchState, voiceSettings.language);
    audioFeedback.speak(text, {
      language: voiceSettings.language,
      rate: voiceSettings.speechRate,
      enabled: true,
      echoGuardMs: voiceSettings.echoGuardMs,
    });
  });
  $('btn-refresh-diag').addEventListener('click', renderDiagnostics);

  // Language selectors (synced)
  const setLanguage = (lang) => {
    voiceSettings = { ...voiceSettings, language: lang };
    storage.setVoiceSettings(voiceSettings);
    voiceEngine.setLanguage(lang);
    renderVoiceSettings();
    renderScoreboard();
    renderDiagnostics();
    const label =
      lang === 'mr-IN'
        ? 'Voice language: Marathi (India) — मराठी'
        : lang === 'hi-IN'
          ? 'Voice language: Hindi (India) — हिंदी'
          : 'Voice language: English (India)';
    showToast(label);
  };
  $('voice-lang-select').addEventListener('change', (e) => setLanguage(e.target.value));
  $('quick-lang-select').addEventListener('change', (e) => setLanguage(e.target.value));

  // Voice safeguards settings
  $('voice-confidence').addEventListener('input', (e) => {
    const val = Number(e.target.value) / 100;
    voiceSettings = { ...voiceSettings, confidenceThreshold: val };
    storage.setVoiceSettings(voiceSettings);
    $('voice-confidence-val').textContent = `${e.target.value}%`;
  });
  $('voice-cooldown').addEventListener('input', (e) => {
    const val = Number(e.target.value);
    voiceSettings = { ...voiceSettings, cooldownMs: val };
    storage.setVoiceSettings(voiceSettings);
    $('voice-cooldown-val').textContent = `${(val / 1000).toFixed(2).replace(/\.00$/, '.0')}s`;
  });
  $('voice-rate').addEventListener('input', (e) => {
    const val = Number(e.target.value);
    voiceSettings = { ...voiceSettings, speechRate: val };
    storage.setVoiceSettings(voiceSettings);
    $('voice-rate-val').textContent = `${val.toFixed(2).replace(/0$/, '')}x`;
  });
  $('chk-require-action').addEventListener('change', (e) => {
    voiceSettings = { ...voiceSettings, requireActionWord: e.target.checked };
    storage.setVoiceSettings(voiceSettings);
  });
  $('chk-announce-score').addEventListener('change', (e) => {
    voiceSettings = { ...voiceSettings, announceScore: e.target.checked };
    storage.setVoiceSettings(voiceSettings);
  });
  $('chk-play-sounds').addEventListener('change', (e) => {
    voiceSettings = { ...voiceSettings, playSounds: e.target.checked };
    storage.setVoiceSettings(voiceSettings);
  });
  $('chk-strict-zero').addEventListener('change', (e) => {
    voiceSettings = { ...voiceSettings, strictZeroConfidence: e.target.checked };
    storage.setVoiceSettings(voiceSettings);
  });

  // Voice Simulator
  $('btn-sim-run').addEventListener('click', () => {
    const phrase = $('sim-input').value.trim();
    const conf = Number($('sim-conf').value);
    handleIncomingVoiceTranscript(phrase, { confidence: conf, source: 'simulator' });
  });
  $('sim-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-sim-run').click();
  });
  $('btn-clear-voice-log').addEventListener('click', () => {
    voiceLog = [];
    renderVoiceLog();
  });

  // Teams View controls
  $('btn-save-team-names').addEventListener('click', () => {
    saveTeamNamesBoth(
      $('input-team-a-name').value,
      $('input-team-a-alias').value,
      $('input-team-b-name').value,
      $('input-team-b-alias').value,
    );
  });

  const addPlayerFromInput = () => {
    const name = $('input-new-player').value.trim();
    const rating = Number($('select-new-rating').value);
    const created = createPlayer(name, rating, true);
    if (!created) return;
    players.push(created);
    storage.setPlayers(players);
    $('input-new-player').value = '';
    const balanced = balanceTeams(players);
    assignment = { teamA: balanced.teamA, teamB: balanced.teamB };
    storage.setAssignment(assignment);
    syncRosterToMatch();
    renderTeamsView();
    showToast(`Added ${created.name} & re-balanced`);
  };
  $('btn-add-player').addEventListener('click', addPlayerFromInput);
  $('input-new-player').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addPlayerFromInput();
  });

  const applyQuickCount = (targetCount) => {
    players.forEach((p, idx) => {
      p.present = idx < targetCount;
    });
    storage.setPlayers(players);
    const res = balanceTeams(players);
    assignment = { teamA: res.teamA, teamB: res.teamB };
    storage.setAssignment(assignment);
    syncRosterToMatch();
    renderTeamsView();
    showToast(`${res.stats.note}`);
  };
  $('btn-preset-10').addEventListener('click', () => applyQuickCount(10));
  $('btn-preset-11').addEventListener('click', () => applyQuickCount(11));
  $('btn-preset-12').addEventListener('click', () => applyQuickCount(12));
  $('btn-select-all').addEventListener('click', () => applyQuickCount(players.length));
  $('btn-select-none').addEventListener('click', () => applyQuickCount(0));

  $('btn-auto-balance').addEventListener('click', () => {
    const res = balanceTeams(players, { shuffle: false });
    assignment = { teamA: res.teamA, teamB: res.teamB };
    storage.setAssignment(assignment);
    syncRosterToMatch();
    renderTeamsView();
    showToast(`Balanced: ${res.stats.note}`);
  });
  $('btn-reshuffle').addEventListener('click', () => {
    const res = balanceTeams(players, { shuffle: true });
    assignment = { teamA: res.teamA, teamB: res.teamB };
    storage.setAssignment(assignment);
    syncRosterToMatch();
    renderTeamsView();
    showToast(`Shuffled: ${res.stats.note}`);
  });

  // Rules View
  $('btn-save-rules').addEventListener('click', () => {
    const updated = normalizeRules({
      bestOf: Number($('rule-best-of').value),
      winBy: Number($('rule-win-by').value),
      regularSetPoints: Number($('rule-regular-pts').value),
      decidingSetPoints: Number($('rule-deciding-pts').value),
      pointCap: Number($('rule-point-cap').value),
      autoAdvanceSet: $('chk-auto-advance').checked,
      announceSideSwitch: $('chk-side-switch').checked,
    });
    rules = updated;
    storage.setRules(rules);
    matchState = updateMatchRules(matchState, rules);
    persistMatch();
    renderRulesForm();
    renderScoreboard();
    showToast('Scoring rules saved!');
  });
  $('btn-rules-default').addEventListener('click', () => {
    rules = { ...DEFAULT_RULES };
    storage.setRules(rules);
    matchState = updateMatchRules(matchState, rules);
    persistMatch();
    renderRulesForm();
    renderScoreboard();
    showToast('Restored default rules (Best of 3: 25/25/15, win by 2)');
  });

  // History export
  $('btn-export-csv').addEventListener('click', () => {
    if (!historyRecords.length) {
      showToast('No match history to export.');
      return;
    }
    downloadFile('courtvoice-history.csv', historyToCsv(historyRecords), 'text/csv;charset=utf-8');
  });
  $('btn-export-json').addEventListener('click', () => {
    if (!historyRecords.length) {
      showToast('No match history to export.');
      return;
    }
    downloadFile('courtvoice-history.json', JSON.stringify(historyRecords, null, 2), 'application/json');
  });
  $('btn-clear-history').addEventListener('click', () => {
    if (!historyRecords.length) return;
    historyRecords = [];
    storage.clearHistory();
    renderHistory();
    showToast('Match history cleared.');
  });

  // Keyboard shortcuts for desktop testing (A = Team A +1, B/L = Team B +1, U/Z = Undo)
  document.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.key.toLowerCase() === 'a') applyScore('A', 'manual');
    else if (e.key.toLowerCase() === 'l') applyScore('B', 'manual');
    else if (e.key.toLowerCase() === 'z' && !e.ctrlKey && !e.metaKey) applyUndo('manual');
  });

  window.addEventListener('online', renderDiagnostics);
  window.addEventListener('offline', renderDiagnostics);
}

// ============================================================================
// Service Worker Registration
// ============================================================================
function registerSW() {
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service worker registration optional if blocked
    });
  }
}

// Boot
applyTheme(storage.getTheme());
bindEvents();
renderAll();
registerSW();
