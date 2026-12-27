/**
 * CourtVoice — Separate Microphone Permission & Speech Recognition Diagnostics Engine
 *
 * CRITICAL DESIGN:
 * Microphone permission (getUserMedia) and Speech Recognition (SpeechRecognition API)
 * are tracked and controlled SEPARATELY. Having mic permission does NOT guarantee
 * Speech Recognition is available or working on Android browsers.
 */

export const MIC_STATUS = {
  UNCHECKED: 'unchecked',
  TESTING: 'testing',
  GRANTED: 'granted',
  DENIED: 'denied',
  NOT_FOUND: 'not_found',
  INSECURE: 'insecure',
  UNSUPPORTED: 'unsupported',
  ERROR: 'error',
};

export const SPEECH_STATUS = {
  UNSUPPORTED: 'unsupported',
  IDLE: 'idle',
  STARTING: 'starting',
  LISTENING: 'listening',
  PAUSED_TTS: 'paused_tts',
  RECONNECTING: 'reconnecting',
  ERROR: 'error',
};

const ERROR_MESSAGES = {
  'not-allowed':
    'Speech recognition blocked (not-allowed). Check Chrome site microphone permission AND Android App Permissions.',
  'service-not-allowed':
    'Speech Recognition service is blocked or unavailable on this browser. Use Android Chrome with Google Speech Services enabled.',
  'audio-capture':
    'Could not capture microphone audio. Close other apps using the mic (recorder, calls) and stop the Mic Test before listening.',
  'no-speech': 'No speech detected during silence window — auto-restarting listener.',
  network:
    'Speech Recognition needs an active internet connection in Android Chrome (or an installed offline speech pack). Manual scoring still works offline.',
  aborted: 'Speech recognition stopped.',
  'language-not-supported':
    'Selected language pack is not supported by this browser speech engine. Try English (India) or install the Hindi/Marathi voice pack in Android settings.',
  'bad-grammar': 'Speech grammar error occurred.',
};

const FATAL_SPEECH_ERRORS = new Set([
  'not-allowed',
  'service-not-allowed',
  'audio-capture',
  'language-not-supported',
]);

export function getDiagnostics() {
  const isSecure = typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false;
  const hasMediaDevices =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getUserMedia === 'function';
  const SpeechCtor =
    typeof window !== 'undefined'
      ? window.SpeechRecognition || window.webkitSpeechRecognition || null
      : null;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isAndroid = /Android/i.test(ua);
  const isChrome = /Chrome\/\d+/i.test(ua) && !/EdgA|OPR|SamsungBrowser/i.test(ua);
  const isSamsung = /SamsungBrowser/i.test(ua);
  const isFirefox = /Firefox/i.test(ua);
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

  return {
    isSecure,
    protocol: typeof window !== 'undefined' ? window.location.protocol : '',
    origin: typeof window !== 'undefined' ? window.location.origin : '',
    hasMediaDevices,
    hasSpeechRecognition: Boolean(SpeechCtor),
    speechEngineName:
      typeof window !== 'undefined' && window.SpeechRecognition
        ? 'SpeechRecognition (Standard)'
        : typeof window !== 'undefined' && window.webkitSpeechRecognition
          ? 'webkitSpeechRecognition (Chrome/WebKit)'
          : 'Not available',
    isAndroid,
    isChrome,
    isSamsung,
    isFirefox,
    isOnline,
    hasWakeLock: typeof navigator !== 'undefined' && 'wakeLock' in navigator,
    browserLabel: isAndroid
      ? isChrome
        ? 'Android Chrome'
        : isSamsung
          ? 'Samsung Internet'
          : isFirefox
            ? 'Android Firefox'
            : 'Android Browser'
      : isChrome
        ? 'Desktop Chrome'
        : isFirefox
          ? 'Firefox'
          : 'Browser',
  };
}

export class VoiceEngine {
  constructor({ onMicState, onSpeechState, onResult, onInterim, onAudioLevel } = {}) {
    this.onMicState = onMicState || (() => {});
    this.onSpeechState = onSpeechState || (() => {});
    this.onResult = onResult || (() => {});
    this.onInterim = onInterim || (() => {});
    this.onAudioLevel = onAudioLevel || (() => {});

    this.micStatus = MIC_STATUS.UNCHECKED;
    this.micMessage = 'Not tested yet — tap "Test Microphone"';
    this.micStream = null;
    this.audioCtx = null;
    this.levelTimer = null;
    this.testStopTimer = null;

    this.speechStatus = SPEECH_STATUS.IDLE;
    this.speechMessage = 'Ready to listen';
    this.recognition = null;
    this.language = 'en-IN';
    this.userWantsListening = false;
    this.isPausedForTTS = false;
    this.restartTimer = null;
    this.reconnectAttempts = 0;
    this.networkErrorStreak = 0;
    this.maxReconnectAttempts = 12;
    this.lastProcessedResultKey = '';

    this._initInitialStatus();
  }

  _initInitialStatus() {
    const diag = getDiagnostics();
    if (!diag.isSecure) {
      this._setMicState(
        MIC_STATUS.INSECURE,
        `Insecure origin (${diag.protocol}//). Android Chrome blocks the microphone without HTTPS.`,
      );
    } else if (!diag.hasMediaDevices) {
      this._setMicState(
        MIC_STATUS.UNSUPPORTED,
        'This browser does not expose navigator.mediaDevices.getUserMedia.',
      );
    }

    if (!diag.hasSpeechRecognition) {
      this._setSpeechState(
        SPEECH_STATUS.UNSUPPORTED,
        'Web Speech API is not supported in this browser. Open in Android Chrome for voice scoring.',
      );
    }

    // Read permission state passively without triggering a prompt
    if (diag.isSecure && typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' })
        .then((status) => {
          this._syncPermissionResult(status.state);
          status.onchange = () => this._syncPermissionResult(status.state);
        })
        .catch(() => {
          // Some browsers throw for 'microphone' query name
        });
    }
  }

  _syncPermissionResult(state) {
    if (this.micStatus === MIC_STATUS.TESTING) return;
    if (state === 'granted') {
      this._setMicState(MIC_STATUS.GRANTED, 'Microphone permission is allowed.');
    } else if (state === 'denied') {
      this._setMicState(
        MIC_STATUS.DENIED,
        'Microphone access is blocked. Tap the lock icon in Chrome’s address bar → Permissions → Microphone → Allow.',
      );
    } else if (state === 'prompt') {
      this._setMicState(MIC_STATUS.UNCHECKED, 'Permission not granted yet — tap "Test Microphone".');
    }
  }

  _setMicState(status, message) {
    this.micStatus = status;
    this.micMessage = message;
    this.onMicState({ status, message });
  }

  _setSpeechState(status, message, extra = {}) {
    this.speechStatus = status;
    this.speechMessage = message;
    this.onSpeechState({
      status,
      message,
      isListening: this.userWantsListening,
      reconnectAttempts: this.reconnectAttempts,
      ...extra,
    });
  }

  setLanguage(lang) {
    this.language = lang || 'en-IN';
    if (this.userWantsListening && this.recognition) {
      // Restart cleanly so new language takes effect immediately
      this._safeStopRecognitionInstance();
      this._scheduleRestart(250, `Switching language to ${this.language}...`);
    }
  }

  /**
   * Explicit microphone permission + live audio level test.
   * Cleanly releases the MediaStream afterwards so SpeechRecognition can grab the mic on Android.
   */
  async testMicrophone(durationMs = 5500) {
    const diag = getDiagnostics();
    if (!diag.isSecure) {
      this._setMicState(
        MIC_STATUS.INSECURE,
        'Microphone requires HTTPS. Deploy to GitHub Pages / Netlify / Cloudflare Pages or use localhost.',
      );
      return { ok: false, status: MIC_STATUS.INSECURE };
    }
    if (!diag.hasMediaDevices) {
      this._setMicState(MIC_STATUS.UNSUPPORTED, 'Microphone API (getUserMedia) unavailable in this browser.');
      return { ok: false, status: MIC_STATUS.UNSUPPORTED };
    }

    // Pause SpeechRecognition during mic test so Android doesn't hit audio-capture conflict
    const wasListening = this.userWantsListening;
    if (wasListening) {
      this.stopListening({ quiet: true });
    }
    this.stopMicTest();

    this._setMicState(MIC_STATUS.TESTING, 'Requesting microphone & measuring live audio level...');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      this.micStream = stream;
      const track = stream.getAudioTracks()[0];
      const trackLabel = track?.label || 'Default Microphone';
      this._setMicState(
        MIC_STATUS.TESTING,
        `Mic working! Speak loudly now to test level (${trackLabel})...`,
      );

      let peak = 0;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        const ctx = new AC();
        this.audioCtx = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        this.levelTimer = setInterval(() => {
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / data.length);
          const level = Math.min(100, Math.round(rms * 320));
          if (level > peak) peak = level;
          this.onAudioLevel({ level, peak, active: true });
        }, 65);
      }

      return await new Promise((resolve) => {
        this.testStopTimer = setTimeout(() => {
          this.stopMicTest();
          const note =
            peak >= 12
              ? `Microphone verified! Peak level ${peak}% (${trackLabel}).`
              : `Permission granted (${trackLabel}), but audio was quiet (peak ${peak}%). Check mic volume or try speaking closer.`;
          this._setMicState(MIC_STATUS.GRANTED, note);
          resolve({ ok: true, status: MIC_STATUS.GRANTED, peak, label: trackLabel });
        }, durationMs);
      });
    } catch (err) {
      this.stopMicTest();
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this._setMicState(
          MIC_STATUS.DENIED,
          'Microphone permission denied. See the Android Chrome fix steps below to re-enable it.',
        );
        return { ok: false, status: MIC_STATUS.DENIED, error: name };
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this._setMicState(MIC_STATUS.NOT_FOUND, 'No microphone device found on this phone/computer.');
        return { ok: false, status: MIC_STATUS.NOT_FOUND, error: name };
      }
      if (name === 'NotReadableError' || name === 'TrackStartError') {
        this._setMicState(
          MIC_STATUS.ERROR,
          'Microphone is busy in another app. Close other audio apps and try again.',
        );
        return { ok: false, status: MIC_STATUS.ERROR, error: name };
      }
      this._setMicState(MIC_STATUS.ERROR, `Microphone error: ${err?.message || name || 'Unknown error'}`);
      return { ok: false, status: MIC_STATUS.ERROR, error: name };
    }
  }

  stopMicTest() {
    if (this.testStopTimer) {
      clearTimeout(this.testStopTimer);
      this.testStopTimer = null;
    }
    if (this.levelTimer) {
      clearInterval(this.levelTimer);
      this.levelTimer = null;
    }
    if (this.micStream) {
      try {
        this.micStream.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
      this.micStream = null;
    }
    if (this.audioCtx) {
      try {
        this.audioCtx.close();
      } catch {
        // ignore
      }
      this.audioCtx = null;
    }
    this.onAudioLevel({ level: 0, peak: 0, active: false });
  }

  startListening() {
    const diag = getDiagnostics();
    if (!diag.isSecure) {
      this._setSpeechState(
        SPEECH_STATUS.ERROR,
        'HTTPS required: Android Chrome blocks Speech Recognition on insecure HTTP/file pages.',
      );
      return false;
    }
    if (!diag.hasSpeechRecognition) {
      this._setSpeechState(
        SPEECH_STATUS.UNSUPPORTED,
        'Speech Recognition is not supported in this browser. Please use Android Chrome.',
      );
      return false;
    }

    // Ensure mic test stream is released so Android doesn't fail with audio-capture
    this.stopMicTest();

    this.userWantsListening = true;
    this.reconnectAttempts = 0;
    this.networkErrorStreak = 0;
    this.lastProcessedResultKey = '';
    this._startRecognitionInstance();
    return true;
  }

  stopListening({ quiet = false } = {}) {
    this.userWantsListening = false;
    this.isPausedForTTS = false;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this._safeStopRecognitionInstance();
    if (!quiet && this.speechStatus !== SPEECH_STATUS.UNSUPPORTED) {
      this._setSpeechState(SPEECH_STATUS.IDLE, 'Stopped — tap "Start Listening" to resume.');
    }
  }

  /**
   * Called by audio feedback when TTS starts/ends so the phone never hears its own announcement.
   */
  setPausedForTTS(speaking, echoGuardMs = 600) {
    if (!this.userWantsListening) return;
    if (speaking) {
      this.isPausedForTTS = true;
      this._setSpeechState(SPEECH_STATUS.PAUSED_TTS, 'Paused briefly while announcing score...');
    } else {
      setTimeout(() => {
        if (!this.userWantsListening) return;
        this.isPausedForTTS = false;
        if (this.speechStatus === SPEECH_STATUS.PAUSED_TTS) {
          this._setSpeechState(SPEECH_STATUS.LISTENING, `Listening (${this.language})...`);
        }
      }, echoGuardMs);
    }
  }

  _safeStopRecognitionInstance() {
    if (!this.recognition) return;
    const inst = this.recognition;
    this.recognition = null;
    inst.onstart = null;
    inst.onresult = null;
    inst.onerror = null;
    inst.onend = null;
    try {
      inst.abort();
    } catch {
      // ignore
    }
  }

  _scheduleRestart(delayMs, message) {
    if (!this.userWantsListening) return;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > this.maxReconnectAttempts) {
      this.userWantsListening = false;
      this._setSpeechState(
        SPEECH_STATUS.ERROR,
        'Listening stopped after repeated disconnects. Tap "Start Listening" to retry.',
      );
      return;
    }
    this._setSpeechState(SPEECH_STATUS.RECONNECTING, message || 'Reconnecting speech engine...');
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.userWantsListening) {
        this._startRecognitionInstance();
      }
    }, delayMs);
  }

  _startRecognitionInstance() {
    const SpeechCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechCtor) {
      this._setSpeechState(SPEECH_STATUS.UNSUPPORTED, 'Speech Recognition API unavailable.');
      return;
    }

    this._safeStopRecognitionInstance();
    this._setSpeechState(SPEECH_STATUS.STARTING, `Starting listener (${this.language})...`);

    const rec = new SpeechCtor();
    rec.lang = this.language;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    this.recognition = rec;

    rec.onstart = () => {
      this.reconnectAttempts = 0;
      this.networkErrorStreak = 0;
      if (this.micStatus === MIC_STATUS.UNCHECKED) {
        this._setMicState(MIC_STATUS.GRANTED, 'Microphone active via Speech Recognition.');
      }
      if (this.isPausedForTTS) {
        this._setSpeechState(SPEECH_STATUS.PAUSED_TTS, 'Paused briefly while announcing score...');
      } else {
        this._setSpeechState(SPEECH_STATUS.LISTENING, `Listening (${this.language})...`);
      }
    };

    rec.onresult = (event) => {
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const top = res[0];
        const transcript = top?.transcript || '';
        const confidence = typeof top?.confidence === 'number' ? top.confidence : 0;

        if (res.isFinal) {
          const resultKey = `${i}:${transcript.trim().toLowerCase()}`;
          if (resultKey === this.lastProcessedResultKey) continue;
          this.lastProcessedResultKey = resultKey;

          const alternatives = [];
          for (let j = 0; j < res.length; j++) {
            alternatives.push({
              transcript: res[j].transcript,
              confidence: res[j].confidence,
            });
          }

          this.onInterim('');
          this.onResult({
            transcript,
            confidence,
            alternatives,
            isPausedForTTS: this.isPausedForTTS,
          });
        } else {
          interimText += transcript;
        }
      }
      if (interimText && !this.isPausedForTTS) {
        this.onInterim(interimText.trim());
      }
    };

    rec.onerror = (event) => {
      const code = event?.error || 'unknown';
      const friendly = ERROR_MESSAGES[code] || `Speech error: ${code}`;

      if (code === 'no-speech') {
        // Normal silence timeout on Android Chrome — let onend auto-restart cleanly
        return;
      }

      if (code === 'aborted' && !this.userWantsListening) {
        return;
      }

      if (code === 'not-allowed') {
        this._setMicState(
          MIC_STATUS.DENIED,
          'Microphone permission denied. Allow mic in Chrome site settings and Android app settings.',
        );
      }

      if (code === 'network') {
        this.networkErrorStreak += 1;
        if (this.networkErrorStreak >= 3) {
          this.userWantsListening = false;
          this._setSpeechState(SPEECH_STATUS.ERROR, friendly);
          return;
        }
        this._scheduleRestart(1800, 'Network hiccup — retrying speech recognition...');
        return;
      }

      if (FATAL_SPEECH_ERRORS.has(code)) {
        this.userWantsListening = false;
        this._setSpeechState(SPEECH_STATUS.ERROR, friendly);
        return;
      }

      this._setSpeechState(SPEECH_STATUS.ERROR, friendly);
    };

    rec.onend = () => {
      this.onInterim('');
      if (this.recognition === rec) {
        this.recognition = null;
      }
      if (!this.userWantsListening) {
        if (this.speechStatus !== SPEECH_STATUS.ERROR && this.speechStatus !== SPEECH_STATUS.UNSUPPORTED) {
          this._setSpeechState(SPEECH_STATUS.IDLE, 'Stopped — tap "Start Listening" to resume.');
        }
        return;
      }
      // Auto-reconnect cleanly after Android Chrome's automatic session timeout
      const backoff = Math.min(2500, 350 + this.reconnectAttempts * 250);
      this._scheduleRestart(backoff, 'Refreshing voice listener...');
    };

    try {
      rec.start();
    } catch (err) {
      if (String(err?.message || '').includes('already started')) return;
      this._scheduleRestart(700, `Retrying start (${err?.name || 'busy'})...`);
    }
  }
}
