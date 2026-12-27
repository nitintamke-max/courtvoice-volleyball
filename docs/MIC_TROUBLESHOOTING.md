# Microphone Permission & Voice Recognition Troubleshooting Guide (Android Chrome)

CourtVoice treats **Microphone Permission** (`getUserMedia`) and **Speech Recognition** (`SpeechRecognition` / Google Speech Service) as **two separate checks**. Having microphone permission granted does *not* automatically guarantee voice commands work.

Use the **Voice & Mic** tab inside the app to pinpoint which layer failed.

---

## Diagnostic Flowchart

1. **Card 1 — Secure Context (HTTPS)**
   - **Red ("Insecure Origin"):** You opened the page via `http://` or `file://`.
   - **Fix:** Deploy to HTTPS using [HTTPS_DEPLOYMENT.md](./HTTPS_DEPLOYMENT.md).

2. **Card 2 — Mic Permission (Hardware)**
   - **Red ("Permission Denied"):** Chrome or Android blocked microphone access.
   - **Fix:**
     1. In Android Chrome, tap the **lock / tune icon** left of the address bar.
     2. Tap **Permissions → Microphone → Allow**.
     3. If no toggle appears, go to **Chrome Settings → Site settings → Microphone** and ensure this site is NOT under "Blocked".
     4. Open **Android Settings → Apps → Chrome → Permissions → Microphone → Allow only while using the app**.
     5. Reload CourtVoice and tap **Test Microphone Permission**.
   - **Error ("Microphone is busy in another app"):** Stop any voice recorder, call, WhatsApp voice note, or background mic app.

3. **Card 3 — Speech Recognition API**
   - **Red ("Unsupported Browser"):** You are likely using Firefox, DuckDuckGo, or an embedded in-app browser (WhatsApp/Instagram webview).
   - **Fix:** Tap **⋮ → Open in Chrome** (use official **Google Chrome for Android**).
   - **Error: `service-not-allowed`:** Google Speech Recognition service is disabled or restricted on the device.
     - Check **Android Settings → Apps → Speech Recognition and Synthesis from Google** (ensure it is enabled and updated).
     - Check **Android Settings → System → Languages & input → Voice input** is set to Google.
   - **Error: `audio-capture`:** Another process (or a running Mic Test) is holding the mic. Stop the Mic Test, wait 1 second, and tap **Start Listening**.
   - **Error: `network`:** Chrome's cloud speech engine cannot reach Google servers.
     - Verify mobile data / Wi-Fi is turned ON.
     - Optional: Download offline language packs in **Android Settings → System → Languages → On-device speech recognition** (English India / Hindi India) if your Android version supports it.
   - **Error: `language-not-supported`:** Switch language temporarily to **English (India)** (`en-IN`), and download Hindi (India) or Marathi (India) in Google App / Android Speech settings.

4. **Card 4 — Speaker / TTS (Announcements)**
   - Tap **Test Speaker**. If silent:
     - Check phone **Media volume** (not Ring volume!).
     - Ensure Bluetooth isn't silently routed to disconnected earbuds.
     - In **Android Settings → Accessibility / Text-to-speech output**, choose **Speech Services by Google** and install `en-IN`, `hi-IN`, and `mr-IN` voice data.

---

## Why the Previous HTML Prototype Failed on Android

Common causes of Android mic failures in simple single-file prototypes:
1. Opened from local file manager (`content://` or `file://`) or plain LAN `http://`.
2. Calling `SpeechRecognition.start()` without explicitly verifying `getUserMedia` permission first.
3. Holding an open `getUserMedia` audio stream at the same time as `SpeechRecognition.start()`, triggering `audio-capture` crashes on Android. *(CourtVoice automatically closes the Mic Test stream before starting Speech Recognition.)*
4. Never restarting after Android Chrome's automatic `no-speech` / silence session timeout. *(CourtVoice auto-reconnects with exponential backoff.)*
5. Phone speaker announcements looping back into the microphone and double-scoring. *(CourtVoice mutes command processing while speaking + adds a `600ms` echo guard.)*

---

## Outdoor Morning Court Tips

- **Positioning:** Place the phone 1–2 meters from the scorer/net edge, pointing the bottom microphone toward the court and away from wind.
- **Avoid wind buffeting:** Place the phone inside an open stand slightly sheltered from direct morning breeze.
- **Bluetooth speaker:** Pairing a compact outdoor speaker makes score announcements audible to all 10–12 players AND reduces the chance of mis-hearing.
- **Say clear two-word commands:** Pause briefly and say **`"Warriors point"`**, **`"Eagles score"`**, **`"Undo"`**, or **`"Show score"`** (Hindi: **`"वॉरियर्स पॉइंट"`**, **`"वापस"`**, **`"स्कोर बताओ"`**; Marathi: **`"वॉरियर्स गुण"`**, **`"मागे"`**, **`"स्कोर सांगा"`**).
- **If voice misses in loud wind:** Lower the Confidence Threshold slightly (`65% → 55%`) in **Voice & Mic**, OR keep **Require action word** ON and tap the giant **`+1`** backup button whenever needed.
- **Battery saver / screen lock:** Disable battery optimization for Chrome if Android kills the tab, keep the screen awake using the **☀️** button, and do **not** lock the screen during a match.
