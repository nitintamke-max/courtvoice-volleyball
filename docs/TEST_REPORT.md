# CourtVoice — Test Report

**Date:** December 27, 2026  
**Version:** `1.0.0`  
**Test Environment:** Node.js `v22.23.5` (`node --test`), Chromium Browser QA (`1280×712` desktop & `390×844` mobile) served via `http://127.0.0.1:8765`.

> **Transparency Note:** Automated unit tests and interactive browser UI tests were executed and passed in this environment. Physical outdoor morning court tests (live Android Chrome microphone permission toggle, wind noise, real speaker echo, Bluetooth audio, and Wake Lock battery behavior on the target Android phone) **must be verified on-device** after deploying to HTTPS — a ready-to-use checklist is included below.

---

## 1. Automated Unit Tests (`npm test` — 18 / 18 Passed)

| Area | Test Case | Result |
|---|---|---|
| Scoring Rules | Default rules: Best of 3 (`25 / 25 / 15`), win by `2` | PASS |
| Deuce & Set Win | Set 1 at `24–24` → `25–24` does not end set → `27–25` wins Set 1 & advances to Set 2 | PASS |
| Deciding Set & Match Win | Full Best-of-3 match (`25–20`, `22–25`, Set 3 deuce `14–14` → `16–14`) triggers `match_won` and blocks extra points | PASS |
| Undo Across Transitions | Undo cleanly reverts normal points, set-winning points, AND match-winning points | PASS |
| Manual Next Set | `autoAdvanceSet: false` pauses on `set_break` until `startNextSet()` | PASS |
| Mid-Match Team Rename | Changing team name/alias mid-match keeps current score intact | PASS |
| 10 Players | Divides evenly into `5 vs 5` (skill rating diff ≤ 1) | PASS |
| 11 Players | Divides into `6 vs 5` with `Odd count (11)` notice | PASS |
| 12 Players | Divides evenly into `6 vs 6` (skill rating diff ≤ 1) | PASS |
| Manual Player Move | Moves player between teams cleanly (`5 vs 7`) with accurate `"Uneven split (12): 5 vs 7"` wording | PASS |
| Attendance Reconciliation | Unchecking an attending player removes them from the active team split | PASS |
| English (`en-IN`) Voice | Recognizes `Warriors point`, `Eagles score`, `Undo`, `Show score`, `What is the score` | PASS |
| Hindi (`hi-IN`) Voice | Recognizes `वॉरियर्स पॉइंट`, `ईगल्स अंक`, `वापस`, `गलत`, `स्कोर बताओ`, `Warriors ek point` | PASS |
| Renamed Team Voice Match | Custom names/aliases (`Sunrise Smashers` / `sun`, `Park Kings`) match; old name (`Warriors`) ignored | PASS |
| Outdoor Noise & Ambiguity | Ignores bare team chatter (`Come on Warriors pass it!`), low confidence (`42%`), both teams mentioned, mixed `Undo Warriors point`, unrelated speech, and TTS echo (`isSpeaking: true`) | PASS |
| Duplicate Cooldown Guard | Blocks repeat `Warriors point` within `2.5s` (`IGNORED_DUPLICATE`); allows after `3.0s` | PASS |
| Zero-Confidence Chrome Fallback | Exact matches work when Chrome omits confidence (`0`); fuzzy guesses rejected safely | PASS |
| TTS Announcements | Generates natural score announcements in both `en-IN` and `hi-IN` | PASS |

Execution duration: `~107ms` · `0` failures · `node --check` passed on all 8 JS files (`src/*.js` and `sw.js`).

---

## 2. Interactive Browser QA Results (`http://localhost:8765`)

| Scenario | Verified Behavior | Result |
|---|---|---|
| Initial Load & Console | HTTP `200 OK`; zero console errors across all tested tabs and actions | PASS |
| Scoreboard Dark Theme (`1280×712`) | Both team cards, `SET 1 / 3`, `TO 25 • WIN BY 2`, status chips, `+1` buttons, Undo, New Match, Reset, Voice button rendered cleanly | PASS |
| Manual Scoring & Undo | `+1 Warriors` ×2 → `2–0`; `+1 Eagles` ×1 → `2–1`; Undo reverted to `2–0` | PASS |
| Live Team Name Edit | Renamed `Warriors` → `Titans`; header and `+1 Titans` updated immediately while keeping `2–0` | PASS |
| Daylight High-Contrast Theme | Toggled to light mode (`data-theme="light"`) and back to dark mode cleanly | PASS |
| Teams Tab (`10 / 11 / 12` & Move) | Verified `Quick 10` (`5v5`), `Quick 11` (`6v5` odd note), `Quick 12` (`6v6`), manual move (`5v7`) | PASS |
| Voice Diagnostics Panel | All 4 separate checks displayed: HTTPS, Mic Permission, Speech Recognition API, Browser/Network/TTS | PASS |
| Voice Simulator — Valid & Guarded | `“Titans point”` → `SCORED` (`3–0`); immediate repeat → `SKIP: DUPLICATE` (no change); `“Titans great serve!”` → `SKIP: NO_ACTION` (no change) | PASS |
| Quick Match Completion & History | Set rules to `5 / 5 / Best of 3`; completed `5–0`, `5–0`; Match Complete card displayed; `+1` buttons disabled; archived in Match History | PASS |
| Mobile Scoreboard (`390×844`) | Cards, scores, action buttons, voice bar, and bottom navigation all usable without horizontal overflow | PASS (after fixes below) |

---

## 3. Issues Found During QA & Fixed

1. **PWA Install button visible before eligible on mobile + subtitle clipping (`390×844`)**
   - *Cause:* `.icon-btn { display: inline-flex; }` overrode the native HTML `hidden` attribute on `#btn-install-pwa`, crowding the narrow mobile top bar and clipping `"VOLLEYBALL SCOREKEEPER"`.
   - *Fix:* Added `[hidden] { display: none !important; }`, overflow truncation rules on `.brand-text`, and hid `.brand-sub` at `≤ 520px` so the header stays spotless even when the Install icon appears.
2. **Uneven-split copy on 12 players (`5 vs 7`)**
   - *Cause:* `summarizeSplit()` used `countA !== countB` to label a total of `12` as `"Odd count (12)"`.
   - *Fix:* Separated `isOdd` (`total % 2 === 1`) from `isUneven` (`countA !== countB`). Now 12 players manually split `5 vs 7` displays `"Uneven split (12): 5 vs 7. Move a player or tap Auto-Balance for equal teams."` + added unit test assertion.
3. **Undo button label after mid-match rename**
   - *Cause:* Undo button used the saved historical label string (`Warriors +1`) after renaming `Warriors` → `Titans`.
   - *Fix:* Dynamically formats the Undo button label from `matchState.teams[lastLog.team].name`.
4. **Edit-team toast showed Team B name when editing Team A** *(caught during code review)*
   - *Cause:* `closeEditTeamModal()` cleared `editingTeamSide = null` before building the toast message.
   - *Fix:* Captured `const side = editingTeamSide;` prior to closing the modal.

---

## 4. On-Device Android Field Test Checklist (To Run on Your Court)

After deploying via HTTPS ([HTTPS_DEPLOYMENT.md](./HTTPS_DEPLOYMENT.md)), run through these on your actual Android phone:

- [ ] **HTTPS Check:** Open **Voice & Mic** → confirm **1. Secure Context (HTTPS)** is green.
- [ ] **Mic Denied → Allowed Recovery:** Deny mic permission once → verify **How to re-enable Microphone** steps appear → enable in Chrome site settings → reload → tap **Test Microphone Permission** → confirm live level bar moves when you speak.
- [ ] **English (`en-IN`) Outdoor Accuracy:** Say `"Warriors point"`, `"Eagles score"`, `"Undo"`, `"Show score"` from 2m–4m away. Record hits vs. misses out of 20 attempts.
- [ ] **Hindi (`hi-IN`) Outdoor Accuracy:** Switch selector to **Hindi (IN)** → test `"वॉरियर्स पॉइंट"`, `"ईगल्स अंक"`, `"वापस"`, `"स्कोर बताओ"`.
- [ ] **Outdoor Noise & Cheering:** Talk loudly near the phone calling player names without `"point"` → verify `SKIP: NO_ACTION` and zero accidental score changes.
- [ ] **Echo Guard:** With announcements loud on speaker/Bluetooth, verify the phone does not double-score its own `"Warriors point. Warriors 5, Eagles 4"` readout.
- [ ] **Auto-Reconnect:** Stay silent for 60–90 seconds while listening is ON → confirm it stays listening or reconnects cleanly without freezing.
- [ ] **Wake Lock Duration:** Enable **☀️ Awake** + **⛶ Full-Screen** → confirm the screen stays ON throughout a full morning match (20–30 minutes).
- [ ] **Offline UI Test:** Enable Airplane Mode → reopen installed PWA → confirm Scoreboard, Teams, Undo, and History load and save cleanly.
