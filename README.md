# CourtVoice — Volleyball Smart Scorekeeper (PWA)

An **Android-friendly Progressive Web App (PWA)** designed for daily morning volleyball matches with **10–12 players**, one court-side Android phone, **no camera**, and **hands-free voice scoring** in **English (India)**, **Hindi (India)**, and **Marathi (India)** — backed by huge one-tap manual controls and Undo.

---

## Key Features

- **Hands-Free Voice Scoring (Primary)**
  - Supports **English (`en-IN`)**, **Hindi (`hi-IN`)**, and **Marathi (`mr-IN` — मराठी)** plus common transliterated phrases.
  - Commands: `"[Team name] point"`, `"[Team name] score"`, `"Undo"`, `"Show score"` (Hindi: `"[Team] पॉइंट"`, `"[Team] अंक"`, `"वापस"`, `"स्कोर बताओ"`; Marathi: `"[Team] गुण"`, `"[Team] पॉईंट"`, `"मागे"`, `"रद्द करा"`, `"स्कोर सांगा"`).
  - **Outdoor noise safeguards**: requires action word (`point`/`score`/`पॉइंट`) by default, confidence threshold slider, duplicate cooldown guard (default `2.5s`), ambiguity rejection (e.g., hearing both teams), and **acoustic echo guard** (ignores audio while speaking the updated score).
  - Announces every scored point, set win, match win, undo, and score request via phone speaker.
- **Separate Microphone & Speech Recognition Diagnostics**
  - Explicit **Test Microphone Permission** button with a **live audio input level bar** (`getUserMedia` + `AnalyserNode`).
  - Separately reports HTTPS status, Mic Permission, Speech Recognition API availability, Browser/Network/TTS status.
  - Cleanly releases the microphone stream after testing to prevent Android Chrome `audio-capture` conflicts.
  - Auto-reconnects on normal Android Chrome silence timeouts with clear messages for fatal errors.
- **Daily Player & Team Management**
  - Manage a persistent roster of players with optional skill ratings (`1★–5★`).
  - Quick attendance presets for **10** (`5v5`), **11** (`6v5` with odd-count note), and **12** (`6v6`) players.
  - **Auto-Balance** (skill-rated snake split), **Shuffle Split**, and one-tap manual player moves (`→`, `←`, bench).
  - Editable **team names & optional voice aliases** before and **during** a match (updates scoreboard, voice parser, announcements, and history immediately).
- **Configurable Volleyball Scoring Engine**
  - Default: **Best of 3 sets**, Sets 1 & 2 to **25 points**, deciding Set 3 to **15 points**, **win by 2**.
  - Automatic deuce, set point, match point, set win, and match completion detection.
  - Configurable format (`Best of 1/3/5`), target points, win-by margin (`1` or `2`), optional point cap, auto-advance toggle, and side-switch reminder.
  - Full-stack **Undo** (even reverts set wins and match completion cleanly!).
- **Court-Ready Android PWA**
  - **Dark Court** & **Morning Daylight High-Contrast** themes.
  - Portrait and landscape court-side layouts, readable from across the court.
  - **Full-Screen Scoreboard mode** and **Screen Wake Lock** (`☀️` button, auto-reacquired when returning to the tab).
  - Offline app shell via Service Worker (`sw.js`), plus `localStorage` persistence and CSV/JSON Match History export.
  - **Morning fresh-match banner** when a new day starts.

---

## Project Structure

```text
volleyball-scorekeeper/
├── index.html                 # Main PWA HTML (4 tabs: Scoreboard, Teams, Voice & Mic, Rules/Log)
├── styles.css                 # Outdoor high-contrast Vanilla CSS design system
├── manifest.webmanifest       # Android installable PWA manifest
├── sw.js                      # Offline Service Worker (caches app shell)
├── package.json               # Test & local serve scripts
├── icons/                     # Crisp SVG + PNG icons (180, 192, 512, maskable-512)
├── src/
│   ├── app.js                 # UI controller, modals, Wake Lock, Fullscreen, PWA install
│   ├── scoring.js             # Immutable volleyball scoring engine & undo stack
│   ├── teams.js               # Daily attendance, auto-balance & manual team moves
│   ├── command-parser.js      # English/Hindi parser, noise/duplicate/echo guards, TTS text
│   ├── voice-engine.js        # Separate Mic Permission test & SpeechRecognition manager
│   ├── audio.js               # Web Audio confirmation chimes & SpeechSynthesis wrapper
│   └── storage.js             # localStorage persistence & CSV export
├── tests/
│   ├── scoring.test.mjs       # Scoring, deuce, deciding set, undo, mid-match rename tests
│   ├── teams.test.mjs         # 10/11/12 players, balancing, manual move, attendance tests
│   └── voice.test.mjs         # EN/HI parsing, noise rejection, cooldown, zero-conf tests
└── docs/
    ├── HTTPS_DEPLOYMENT.md    # Free HTTPS hosting & local HTTPS testing guides
    ├── MIC_TROUBLESHOOTING.md # Android Chrome mic permission & SpeechRecognition fixes
    └── TEST_REPORT.md         # Automated + browser QA + outdoor device test checklist
```

---

## Quick Start (Local Development)

Zero build step is required!

### 1. Run locally over `localhost` (secure context for desktop testing)
```bash
cd volleyball-scorekeeper
python3 -m http.server 8080
```
Open **http://localhost:8080** in Chrome.

> **Note:** On Android phones, accessing a PC's LAN IP via `http://192.168.x.x:8080` is **NOT** a secure context — Android Chrome will block the microphone. To test voice scoring on Android, deploy over **HTTPS** using [docs/HTTPS_DEPLOYMENT.md](./docs/HTTPS_DEPLOYMENT.md).

### 2. Run Automated Tests
Requires Node.js 18+ (tested on Node 22):
```bash
npm test
```

### 3. Install on Android Chrome (after HTTPS deployment)
1. Open your HTTPS URL in **Android Chrome**.
2. Tap the **📲 Install** button in the top bar (or Chrome menu **⋮ → Install app / Add to Home screen**).
3. Launch **CourtVoice** from your home screen in standalone full-screen mode.
4. Go to **Voice & Mic** → tap **Test Microphone Permission** → allow access → verify the live audio bar moves.
5. Go back to **Scoreboard** → tap **☀️** (Keep Screen Awake) and **⛶** (Full-Screen) → tap **Start Voice Listening**.

---

## Honest Technical Limits on Android

- **No background / locked-screen listening guarantee:** Android Chrome suspends Web Speech Recognition when the screen locks or the tab goes to the background. Keep the screen awake on the Scoreboard view during the match.
- **Offline vs. Cloud Speech Recognition:** The app interface, manual scoring, Undo, team balancing, rules, and Match History work **100% offline**. However, Chrome's Web Speech Recognition typically needs mobile data or Wi-Fi (unless an offline speech pack is installed in Android's Google/Speech settings).
- **Single-locale recognition:** Android's Web Speech API listens in one primary locale at a time (`en-IN` or `hi-IN`). CourtVoice's parser understands common transliterated Hinglish terms in both modes, and keeps a fast language selector on the Scoreboard. Simultaneous dual-locale recognition is planned if browsers expose native multi-locale support.

---

## Desktop Keyboard Shortcuts

- `A` → Team 1 +1
- `L` → Team 2 +1
- `Z` → Undo last point
