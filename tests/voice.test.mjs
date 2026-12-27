import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVoiceCommand, formatAnnouncement, DEFAULT_VOICE_SETTINGS } from '../src/command-parser.js';
import { createMatch } from '../src/scoring.js';

const TEAMS = {
  A: { name: 'Warriors', alias: 'red, alpha' },
  B: { name: 'Eagles', alias: 'blue, beta' },
};

test('recognizes English (India) scoring, undo, and show score commands', () => {
  const base = { teams: TEAMS, confidence: 0.9, now: 10000 };
  assert.equal(parseVoiceCommand('Warriors point', base).action, 'score');
  assert.equal(parseVoiceCommand('Warriors point', base).team, 'A');
  assert.equal(parseVoiceCommand('Eagles score', base).team, 'B');
  assert.equal(parseVoiceCommand('Undo', base).action, 'undo');
  assert.equal(parseVoiceCommand('Show score', base).action, 'show_score');
  assert.equal(parseVoiceCommand('What is the score', base).action, 'show_score');
});

test('recognizes Hindi (India) Devanagari & Hinglish commands', () => {
  const base = { teams: TEAMS, confidence: 0.92, now: 20000, settings: { ...DEFAULT_VOICE_SETTINGS, language: 'hi-IN' } };
  const p1 = parseVoiceCommand('वॉरियर्स पॉइंट', base);
  assert.equal(p1.action, 'score');
  assert.equal(p1.team, 'A');

  const p2 = parseVoiceCommand('ईगल्स अंक', base);
  assert.equal(p2.action, 'score');
  assert.equal(p2.team, 'B');

  assert.equal(parseVoiceCommand('वापस', base).action, 'undo');
  assert.equal(parseVoiceCommand('गलत', base).action, 'undo');
  assert.equal(parseVoiceCommand('स्कोर बताओ', base).action, 'show_score');
  assert.equal(parseVoiceCommand('Warriors ek point', base).team, 'A');
});

test('dynamically honors renamed teams and custom aliases', () => {
  const customTeams = {
    A: { name: 'Sunrise Smashers', alias: 'sun' },
    B: { name: 'Park Kings', alias: 'kings' },
  };
  const base = { teams: customTeams, confidence: 0.88, now: 30000 };
  assert.equal(parseVoiceCommand('Sunrise point', base).team, 'A');
  assert.equal(parseVoiceCommand('Sun score', base).team, 'A');
  assert.equal(parseVoiceCommand('Park Kings point', base).team, 'B');
  assert.equal(parseVoiceCommand('Warriors point', base).action, 'ignore');
});

test('rejects noisy outdoor chatter, low confidence, ambiguity, and echo during TTS', () => {
  const base = { teams: TEAMS, confidence: 0.9, now: 40000 };

  // Bare team name chatter (no action word)
  const chatter = parseVoiceCommand('Come on Warriors pass it!', base);
  assert.equal(chatter.action, 'ignore');
  assert.equal(chatter.status, 'IGNORED_NO_ACTION');

  // Low confidence transcript
  const lowConf = parseVoiceCommand('Warriors point', { ...base, confidence: 0.42 });
  assert.equal(lowConf.action, 'ignore');
  assert.equal(lowConf.status, 'IGNORED_LOW_CONFIDENCE');

  // Both teams mentioned (ambiguous)
  const both = parseVoiceCommand('Warriors Eagles point', base);
  assert.equal(both.action, 'ignore');
  assert.equal(both.status, 'IGNORED_AMBIGUOUS');

  // Undo + point mixed (ambiguous)
  const mixed = parseVoiceCommand('Undo Warriors point', base);
  assert.equal(mixed.action, 'ignore');
  assert.equal(mixed.status, 'IGNORED_AMBIGUOUS');

  // Random unrelated court speech
  const random = parseVoiceCommand('Good serve bhai watch the line', base);
  assert.equal(random.action, 'ignore');
  assert.equal(random.status, 'IGNORED_UNKNOWN');

  // Acoustic echo while speaker is announcing score
  const echo = parseVoiceCommand('Warriors point', { ...base, isSpeaking: true });
  assert.equal(echo.action, 'ignore');
  assert.equal(echo.status, 'IGNORED_TTS_ACTIVE');
});

test('duplicate cooldown guard blocks repeated scoring within window', () => {
  const t0 = 50000;
  const first = parseVoiceCommand('Warriors point', {
    teams: TEAMS,
    confidence: 0.9,
    now: t0,
    lastScoreAt: 0,
  });
  assert.equal(first.action, 'score');

  // 1.2s later inside 2.5s cooldown -> ignored
  const dup = parseVoiceCommand('Warriors point', {
    teams: TEAMS,
    confidence: 0.9,
    now: t0 + 1200,
    lastScoreAt: t0,
  });
  assert.equal(dup.action, 'ignore');
  assert.equal(dup.status, 'IGNORED_DUPLICATE');

  // 3.0s later outside cooldown -> allowed
  const ok = parseVoiceCommand('Warriors point', {
    teams: TEAMS,
    confidence: 0.9,
    now: t0 + 3000,
    lastScoreAt: t0,
  });
  assert.equal(ok.action, 'score');
});

test('handles Android Chrome omitting confidence (0) safely', () => {
  // Exact match allowed when strictZeroConfidence is false
  const exact = parseVoiceCommand('Warriors point', {
    teams: TEAMS,
    confidence: 0,
    now: 60000,
    settings: { ...DEFAULT_VOICE_SETTINGS, strictZeroConfidence: false },
  });
  assert.equal(exact.action, 'score');

  // Fuzzy typo rejected when confidence is 0
  const fuzzy = parseVoiceCommand('Wariorsx point', {
    teams: TEAMS,
    confidence: 0,
    now: 60000,
    settings: { ...DEFAULT_VOICE_SETTINGS, strictZeroConfidence: false },
  });
  assert.equal(fuzzy.action, 'ignore');
  assert.equal(fuzzy.status, 'IGNORED_LOW_CONFIDENCE');
});

test('formats spoken announcements in English (India), Hindi (India), and Marathi (India)', () => {
  const state = createMatch({ teamAName: 'Warriors', teamBName: 'Eagles' });
  state.scores = { A: 12, B: 10 };
  const en = formatAnnouncement({ type: 'point', team: 'A', situation: { type: 'normal' } }, state, 'en-IN');
  assert.match(en, /Warriors point\. Warriors 12, Eagles 10/);

  const hi = formatAnnouncement({ type: 'point', team: 'A', situation: { type: 'normal' } }, state, 'hi-IN');
  assert.match(hi, /Warriors को पॉइंट/);
  assert.match(hi, /12/);

  const mr = formatAnnouncement({ type: 'point', team: 'A', situation: { type: 'normal' } }, state, 'mr-IN');
  assert.match(mr, /Warriors ला एक गुण/);
  assert.match(mr, /12/);

  const mrSet = formatAnnouncement(
    {
      type: 'set_won',
      winner: 'B',
      setNumber: 1,
      setScore: { A: 23, B: 25 },
      setsWon: { A: 0, B: 1 },
      sideSwitch: true,
    },
    state,
    'mr-IN',
  );
  assert.match(mrSet, /Eagles ने सेट 1 जिंकला/);
  assert.match(mrSet, /कृपया बाजू बदला/);

  const mrUndo = formatAnnouncement({ type: 'undo' }, state, 'mr-IN');
  assert.match(mrUndo, /मागील गुण रद्द केला/);
});

test('recognizes Marathi (India) Devanagari & Romanized commands and rejects chatter', () => {
  const base = {
    teams: TEAMS,
    confidence: 0.91,
    now: 70000,
    settings: { ...DEFAULT_VOICE_SETTINGS, language: 'mr-IN' },
  };
  const p1 = parseVoiceCommand('वॉरियर्स गुण', base);
  assert.equal(p1.action, 'score');
  assert.equal(p1.team, 'A');

  const p2 = parseVoiceCommand('ईगल्स पॉईंट', base);
  assert.equal(p2.action, 'score');
  assert.equal(p2.team, 'B');

  const p3 = parseVoiceCommand('टीम अ एक गुण', base);
  assert.equal(p3.action, 'score');
  assert.equal(p3.team, 'A');

  const p4 = parseVoiceCommand('Warriors ek gun', base);
  assert.equal(p4.action, 'score');
  assert.equal(p4.team, 'A');

  assert.equal(parseVoiceCommand('मागे', base).action, 'undo');
  assert.equal(parseVoiceCommand('रद्द करा', base).action, 'undo');
  assert.equal(parseVoiceCommand('चूक', base).action, 'undo');
  assert.equal(parseVoiceCommand('स्कोर सांगा', base).action, 'show_score');
  assert.equal(parseVoiceCommand('गुण किती', base).action, 'show_score');
  assert.equal(parseVoiceCommand('score sanga', base).action, 'show_score');

  // Bare team name without action keyword in Marathi should still be ignored safely
  const noise = parseVoiceCommand('शाब्बास वॉरियर्स', base);
  assert.equal(noise.action, 'ignore');
  assert.equal(noise.status, 'IGNORED_NO_ACTION');
});
