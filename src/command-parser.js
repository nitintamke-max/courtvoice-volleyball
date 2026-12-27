/**
 * CourtVoice — English (India), Hindi (India) & Marathi (India) Voice Command Parser
 * Prioritizes accuracy and zero false-positive scoring in noisy outdoor courts.
 */

const POINT_KEYWORDS = [
  // English
  'point', 'points', 'score', 'scored', 'scores', 'plus', 'one', 'won', 'win', 'goal',
  // Common Android Chrome en-IN mishears for "point"
  'poin', 'pint', 'paint',
  // Hinglish / Romanized Hindi & Marathi
  'ek', 'ank', 'gun', 'ek gun', 'milala', 'paunt', 'poynt', 'poyint', 'paints',
  // Hindi & Marathi Devanagari
  'पॉइंट', 'पॉइंट्स', 'पॉईंट', 'पॉईंट्स', 'प्वाइंट', 'प्वॉइंट', 'प्वाइंट्स', 'पाइंट', 'पॉइन्ट',
  'अंक', 'गुण', 'स्कोर', 'एक', 'जीता', 'मिला', 'मिळाला', 'जिंकला', 'प्लस',
];

const UNDO_KEYWORDS = [
  // English
  'undo', 'cancel', 'mistake', 'wrong', 'revert', 'back', 'delete',
  // Common Android Chrome mishears for "undo"
  'undu', 'on do', 'and do', 'under last',
  // Hinglish / Romanized Hindi & Marathi
  'wapas', 'vapas', 'galat', 'hatao', 'piche', 'peecha', 'radd', 'cancel karo',
  'mage', 'maghari', 'chuk', 'chukiche', 'kadha', 'hatva', 'parat ghya', 'purvavat',
  // Hindi & Marathi Devanagari
  'अंडू', 'अनडू', 'वापस', 'गलत', 'रद्द', 'रद्द करा', 'हटाओ', 'पीछे', 'कैंसल', 'मिटाओ',
  'मागे', 'माघारी', 'पूर्ववत', 'चूक', 'चुकीचे', 'काढा', 'हटवा', 'परत घ्या',
];

const SHOW_SCORE_KEYWORDS = [
  // English
  'show score', 'what is the score', 'whats the score', "what's the score",
  'current score', 'read score', 'tell score', 'tell the score', 'score please',
  'score update', 'check score', 'announce score', 'score',
  // Hinglish / Romanized Hindi & Marathi
  'score kya hai', 'score batao', 'score dikhao', 'kya score hai', 'kitna score hai', 'hisab',
  'score sanga', 'gun sanga', 'score dakhva', 'kiti score', 'gun kiti', 'score kay aahe',
  // Hindi & Marathi Devanagari
  'स्कोर बताओ', 'स्कोर क्या है', 'स्कोर दिखाओ', 'कितना स्कोर', 'क्या स्कोर', 'स्कोर बोलो', 'अंक बताओ',
  'स्कोर सांगा', 'स्कोर दाखवा', 'गुण सांगा', 'गुणफलक', 'किती स्कोर', 'स्कोर काय आहे', 'गुण किती', 'गुण काय',
];

const TEAM_GENERIC_A = [
  'team a', 'team one', 'team 1', 'first team',
  'टीम ए', 'टीम वन', 'टीम 1', 'टीम एक', 'पहली टीम',
  'टीम अ', 'संघ अ', 'संघ एक', 'संघ 1', 'पहिला संघ', 'पहिली टीम',
];
const TEAM_GENERIC_B = [
  'team b', 'team two', 'team 2', 'second team',
  'टीम बी', 'टीम टू', 'टीम 2', 'टीम दो', 'दूसरी टीम',
  'टीम ब', 'संघ ब', 'संघ दोन', 'संघ 2', 'दुसरा संघ', 'दुसरी टीम',
];

const DEVANAGARI_NUM_MAP = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

// Common English team name -> Hindi/Marathi Devanagari phonetic hints for seamless multi-language usability
const TEAM_TRANSLITERATIONS = {
  warriors: ['वॉरियर्स', 'वारियर्स', 'वरियर्स', 'वॉरियर', 'वॉरिअर्स'],
  titans: ['टायटन्स', 'टाइटन्स', 'टायटन', 'टाइटन'],
  eagles: ['ईगल्स', 'इगल्स', 'ईगल'],
  tigers: ['टाइगर्स', 'टाइगर', 'टायगर्स', 'टायगर'],
  lions: ['लायंस', 'लायन', 'लॉयन', 'लायन्स'],
  kings: ['किंग्स', 'किंग', 'किंग्ज'],
  royals: ['रॉयल्स', 'रॉयल'],
  rockets: ['रॉकेट्स', 'रॉकेट'],
  spikers: ['स्पाइकर्स', 'स्पाइकर', 'स्पायकर्स'],
  smashes: ['स्मैशर्स', 'स्मैश'],
  smashers: ['स्मैशर्स', 'स्मैशर', 'स्मॅशर्स'],
  red: ['रेड', 'लाल'],
  blue: ['ब्लू', 'नीला', 'नीली', 'निळा', 'निळी'],
  green: ['ग्रीन', 'हरा', 'हरी', 'हिरवा', 'हिरवी'],
  yellow: ['येलो', 'पीला', 'पीली', 'पिवळा', 'पिवळी'],
  white: ['व्हाइट', 'व्हाईट', 'सफेद', 'पांढरा', 'पांढरी'],
  black: ['ब्लैक', 'ब्लॅक', 'काला', 'काली', 'काळा', 'काळी'],
  orange: ['ऑरेंज', 'केसरी', 'भगवा'],
  gold: ['गोल्ड', 'गोल्डन'],
  alpha: ['अल्फा'],
  beta: ['बीटा'],
  sun: ['सन', 'सूरज', 'सूर्य'],
  star: ['स्टार', 'स्टार्स'],
  stars: ['स्टार्स', 'स्टार'],
  morning: ['मॉर्निंग'],
  hawks: ['हॉक्स', 'हॉक'],
  panthers: ['पैंथर्स', 'पैंथर', 'पँथर्स'],
  sharks: ['शार्क्स', 'शार्क'],
  storm: ['स्टॉर्म'],
  thunder: ['थंडर'],
  maratha: ['मराठा'],
  kesari: ['केसरी'],
};

export const DEFAULT_VOICE_SETTINGS = {
  language: 'en-IN',         // 'en-IN' | 'hi-IN' | 'mr-IN'
  confidenceThreshold: 0.65, // 0.40 - 0.90
  cooldownMs: 2500,          // Duplicate scoring suppression window
  requireActionWord: true,   // Reject bare team names to avoid court chatter misfires
  strictZeroConfidence: false, // If Chrome omits confidence (0), allow only exact strong matches
  announceScore: true,       // Speak updated score via TTS
  playSounds: true,          // Play Web Audio confirmation chimes
  echoGuardMs: 600,          // Extra silence guard after TTS stops
  speechRate: 1.0,
};

export function normalizeText(raw) {
  if (!raw) return '';
  let s = String(raw).toLowerCase();
  for (const [dev, en] of Object.entries(DEVANAGARI_NUM_MAP)) {
    s = s.replaceAll(dev, en);
  }
  // Remove punctuation while keeping Latin letters, Devanagari range (\u0900-\u097F), digits, and spaces
  s = s.replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function buildTeamPhrases(team, genericDefaults) {
  const rawList = [];
  const name = normalizeText(team?.name);
  if (name) {
    rawList.push(name);
    // Add individual significant words if multi-word (length >= 3)
    const parts = name.split(' ').filter((w) => w.length >= 3 && !['the', 'team', 'club', 'fc', 'vc'].includes(w));
    for (const part of parts) {
      rawList.push(part);
      if (TEAM_TRANSLITERATIONS[part]) rawList.push(...TEAM_TRANSLITERATIONS[part]);
    }
    if (TEAM_TRANSLITERATIONS[name]) rawList.push(...TEAM_TRANSLITERATIONS[name]);
  }
  if (team?.alias) {
    for (const piece of String(team.alias).split(/[,/|]+/)) {
      const norm = normalizeText(piece);
      if (norm) rawList.push(norm);
    }
  }
  for (const g of genericDefaults) rawList.push(normalizeText(g));
  return [...new Set(rawList.filter(Boolean))];
}

function matchesPhrase(text, tokens, phrase) {
  if (!phrase) return { matched: false, exact: false };
  // Direct phrase boundary check (works reliably for both Latin and Devanagari)
  const paddedText = ` ${text} `;
  const paddedPhrase = ` ${phrase} `;
  if (paddedText.includes(paddedPhrase)) {
    return { matched: true, exact: true, phrase };
  }
  // Fuzzy single-token check for longer words (length >= 5, distance <= 1; length >= 8, distance <= 2)
  if (!phrase.includes(' ') && phrase.length >= 5) {
    const maxDist = phrase.length >= 8 ? 2 : 1;
    for (const token of tokens) {
      if (Math.abs(token.length - phrase.length) > maxDist) continue;
      if (levenshtein(token, phrase) <= maxDist) {
        return { matched: true, exact: false, phrase };
      }
    }
  }
  return { matched: false, exact: false };
}

function hasAnyKeyword(text, tokens, keywords) {
  for (const kw of keywords) {
    const norm = normalizeText(kw);
    if (!norm) continue;
    const hit = matchesPhrase(text, tokens, norm);
    if (hit.matched) return { matched: true, keyword: kw, exact: hit.exact };
  }
  return { matched: false, keyword: null, exact: false };
}

function findTeamMatch(text, tokens, phrases) {
  let best = null;
  for (const phrase of phrases) {
    const hit = matchesPhrase(text, tokens, phrase);
    if (hit.matched) {
      if (!best || (hit.exact && !best.exact) || phrase.length > best.phrase.length) {
        best = hit;
      }
    }
  }
  return best;
}

/**
 * Pure voice command parser.
 *
 * @param {string} transcript - Raw text from SpeechRecognition or simulator
 * @param {object} context
 * @param {object} context.teams - { A: { name, alias }, B: { name, alias } }
 * @param {object} [context.settings] - voice settings
 * @param {number|null} [context.confidence] - 0..1 (or 0 / null if omitted by engine)
 * @param {number} [context.now] - current timestamp ms
 * @param {number} [context.lastScoreAt] - timestamp ms of last accepted scoring command
 * @param {string} [context.lastScoredKey] - dedupe signature
 * @param {boolean} [context.isSpeaking] - true while TTS is active
 * @param {boolean} [context.matchCompleted] - true if match has already ended
 */
export function parseVoiceCommand(transcript, context) {
  const settings = { ...DEFAULT_VOICE_SETTINGS, ...(context.settings || {}) };
  const now = context.now ?? Date.now();
  const confidence = typeof context.confidence === 'number' ? context.confidence : null;
  const text = normalizeText(transcript);

  if (!text) {
    return { action: 'ignore', status: 'IGNORED_EMPTY', reason: 'Empty transcript', text };
  }

  if (context.isSpeaking) {
    return { action: 'ignore', status: 'IGNORED_TTS_ACTIVE', reason: 'Ignored while speaker was announcing score', text };
  }

  // Confidence guard: reject explicitly reported low confidence
  const confidenceReported = confidence !== null && confidence > 0;
  if (confidenceReported && confidence < settings.confidenceThreshold) {
    return {
      action: 'ignore',
      status: 'IGNORED_LOW_CONFIDENCE',
      reason: `Low confidence (${Math.round(confidence * 100)}% < ${Math.round(settings.confidenceThreshold * 100)}%)`,
      confidence,
      text,
    };
  }
  if (!confidenceReported && settings.strictZeroConfidence) {
    return {
      action: 'ignore',
      status: 'IGNORED_LOW_CONFIDENCE',
      reason: 'Speech engine omitted confidence score (strict mode active)',
      confidence,
      text,
    };
  }

  const tokens = text.split(' ').filter(Boolean);

  // Check intents
  const undoHit = hasAnyKeyword(text, tokens, UNDO_KEYWORDS);
  const pointHit = hasAnyKeyword(text, tokens, POINT_KEYWORDS);
  const phrasesA = buildTeamPhrases(context.teams?.A, TEAM_GENERIC_A);
  const phrasesB = buildTeamPhrases(context.teams?.B, TEAM_GENERIC_B);
  const teamAHit = findTeamMatch(text, tokens, phrasesA);
  const teamBHit = findTeamMatch(text, tokens, phrasesB);

  // Check explicit show-score phrases (more specific first so "show score" doesn't collide with bare "score")
  const explicitShowHit = hasAnyKeyword(
    text,
    tokens,
    SHOW_SCORE_KEYWORDS.filter((k) => k !== 'score' && k !== 'स्कोर'),
  );

  // 1) Ambiguity guard: undo + point/team together
  if (undoHit.matched && (pointHit.matched || teamAHit || teamBHit)) {
    return {
      action: 'ignore',
      status: 'IGNORED_AMBIGUOUS',
      reason: 'Mixed Undo and team/point words — rejected for safety',
      text,
      confidence,
    };
  }

  // 2) Undo command
  if (undoHit.matched) {
    // Cooldown guard for rapid duplicate undos
    if (context.lastUndoAt && now - context.lastUndoAt < Math.min(settings.cooldownMs, 2000)) {
      return {
        action: 'ignore',
        status: 'IGNORED_DUPLICATE',
        reason: `Duplicate undo ignored (${((now - context.lastUndoAt) / 1000).toFixed(1)}s ago)`,
        text,
        confidence,
      };
    }
    return {
      action: 'undo',
      status: 'UNDO',
      reason: `Recognized "${undoHit.keyword}"`,
      text,
      confidence,
      signature: 'undo',
    };
  }

  // 3) Ambiguity guard: both teams mentioned
  if (teamAHit && teamBHit) {
    return {
      action: 'ignore',
      status: 'IGNORED_AMBIGUOUS',
      reason: 'Both team names heard — not scored',
      text,
      confidence,
    };
  }

  // 4) Show score command (explicit phrase, OR bare "score"/"स्कोर" without a team name)
  if (explicitShowHit.matched || (!teamAHit && !teamBHit && (text === 'score' || text === 'स्कोर'))) {
    return {
      action: 'show_score',
      status: 'SHOW_SCORE',
      reason: 'Score readout requested',
      text,
      confidence,
      signature: 'show_score',
    };
  }

  // 5) Scoring command for exactly one team
  if (teamAHit || teamBHit) {
    const team = teamAHit ? 'A' : 'B';
    const hit = teamAHit || teamBHit;

    if (context.matchCompleted) {
      return {
        action: 'ignore',
        status: 'IGNORED_MATCH_OVER',
        reason: 'Match is already complete — start a New Match to score',
        text,
        confidence,
      };
    }

    // Action-word safety check (prevents cheering/shouting a team name from scoring)
    if (settings.requireActionWord && !pointHit.matched) {
      return {
        action: 'ignore',
        status: 'IGNORED_NO_ACTION',
        reason: `Heard "${hit.phrase}" without "point" / "score" / "पॉइंट"`,
        text,
        confidence,
      };
    }

    // If confidence was omitted by browser, require exact match (no fuzzy guessing)
    if (!confidenceReported && !hit.exact) {
      return {
        action: 'ignore',
        status: 'IGNORED_LOW_CONFIDENCE',
        reason: `Fuzzy match "${hit.phrase}" rejected without confidence score`,
        text,
        confidence,
      };
    }

    // Duplicate / cooldown safeguard
    if (context.lastScoreAt && now - context.lastScoreAt < settings.cooldownMs) {
      const remaining = ((settings.cooldownMs - (now - context.lastScoreAt)) / 1000).toFixed(1);
      return {
        action: 'ignore',
        status: 'IGNORED_DUPLICATE',
        reason: `Cooldown active (${remaining}s left) — duplicate prevented`,
        text,
        confidence,
      };
    }

    return {
      action: 'score',
      team,
      status: 'SCORED',
      matchedPhrase: hit.phrase,
      matchedKeyword: pointHit.keyword || '(team-only)',
      reason: `Matched ${context.teams[team].name} (${hit.exact ? 'exact' : 'fuzzy'})`,
      text,
      confidence,
      signature: `score:${team}`,
    };
  }

  return {
    action: 'ignore',
    status: 'IGNORED_UNKNOWN',
    reason: 'No matching volleyball command heard',
    text,
    confidence,
  };
}

/**
 * Generates human-readable spoken announcement in English (India), Hindi (India), or Marathi (India).
 */
export function formatAnnouncement(event, state, language = 'en-IN') {
  const lang = String(language).toLowerCase();
  const isHi = lang.startsWith('hi');
  const isMr = lang.startsWith('mr');
  const nameA = state.teams.A.name;
  const nameB = state.teams.B.name;
  const { A, B } = state.scores;

  if (event.type === 'show_score') {
    if (state.status === 'completed' && state.winner) {
      const winnerName = state.teams[state.winner].name;
      if (isMr) {
        return `सामना समाप्त. ${winnerName} विजयी. सेट स्कोर ${state.setsWon.A} विरुद्ध ${state.setsWon.B}.`;
      }
      return isHi
        ? `मैच समाप्त। ${winnerName} जीता। सेट स्कोर ${state.setsWon.A} और ${state.setsWon.B}।`
        : `Match over. ${winnerName} won. Sets ${state.setsWon.A} to ${state.setsWon.B}.`;
    }
    if (isMr) {
      return `सेट ${state.currentSet}. ${nameA} ${A}, ${nameB} ${B}.`;
    }
    return isHi
      ? `सेट ${state.currentSet}। ${nameA} ${A}, ${nameB} ${B}।`
      : `Set ${state.currentSet}. ${nameA} ${A}, ${nameB} ${B}.`;
  }

  if (event.type === 'point') {
    const teamName = state.teams[event.team].name;
    let suffix = '';
    if (event.situation?.type === 'match_point') {
      const mpTeam = state.teams[event.situation.team].name;
      suffix = isMr
        ? ` ${mpTeam} मॅच पॉईंट!`
        : isHi
          ? ` ${mpTeam} मैच पॉइंट!`
          : ` Match point for ${mpTeam}!`;
    } else if (event.situation?.type === 'set_point') {
      const spTeam = state.teams[event.situation.team].name;
      suffix = isMr
        ? ` ${spTeam} सेट पॉईंट!`
        : isHi
          ? ` ${spTeam} सेट पॉइंट!`
          : ` Set point for ${spTeam}!`;
    } else if (event.situation?.type === 'deuce') {
      suffix = isMr ? ' ड्यूस!' : isHi ? ' ड्यूस!' : ' Deuce!';
    }
    if (isMr) {
      return `${teamName} ला एक गुण. ${nameA} ${A}, ${nameB} ${B}.${suffix}`;
    }
    return isHi
      ? `${teamName} को पॉइंट। ${nameA} ${A}, ${nameB} ${B}।${suffix}`
      : `${teamName} point. ${nameA} ${A}, ${nameB} ${B}.${suffix}`;
  }

  if (event.type === 'set_won') {
    const winnerName = state.teams[event.winner].name;
    const swapNote = event.sideSwitch
      ? isMr
        ? ' कृपया बाजू बदला.'
        : isHi
          ? ' कृपया साइड बदलें।'
          : ' Please switch sides.'
      : '';
    if (isMr) {
      return `${winnerName} ने सेट ${event.setNumber} जिंकला, ${event.setScore.A} विरुद्ध ${event.setScore.B}. सेट स्कोर ${event.setsWon.A} विरुद्ध ${event.setsWon.B}.${swapNote}`;
    }
    return isHi
      ? `${winnerName} ने सेट ${event.setNumber} जीता, ${event.setScore.A} ${event.setScore.B} से। सेट स्कोर ${event.setsWon.A} और ${event.setsWon.B}।${swapNote}`
      : `${winnerName} wins set ${event.setNumber}, ${event.setScore.A} to ${event.setScore.B}. Sets are now ${event.setsWon.A} to ${event.setsWon.B}.${swapNote}`;
  }

  if (event.type === 'match_won') {
    const winnerName = state.teams[event.winner].name;
    if (isMr) {
      return `अभिनंदन! ${winnerName} ने सामना जिंकला! सेट स्कोर ${event.setsWon.A} विरुद्ध ${event.setsWon.B}!`;
    }
    return isHi
      ? `बधाई हो! ${winnerName} ने मैच जीता! सेट स्कोर ${event.setsWon.A} और ${event.setsWon.B}।`
      : `Match complete! ${winnerName} wins the match, ${event.setsWon.A} sets to ${event.setsWon.B}!`;
  }

  if (event.type === 'undo') {
    if (isMr) {
      return `मागील गुण रद्द केला. ${nameA} ${A}, ${nameB} ${B}.`;
    }
    return isHi
      ? `पिछला पॉइंट वापस लिया गया। ${nameA} ${A}, ${nameB} ${B}।`
      : `Last point undone. ${nameA} ${A}, ${nameB} ${B}.`;
  }

  return '';
}
