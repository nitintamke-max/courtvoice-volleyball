/**
 * CourtVoice — Web Audio Confirmation Chimes & Speech Synthesis Announcer
 * Includes speaking-state callbacks so voice recognition never scores its own announcement.
 */

class AudioFeedback {
  constructor() {
    this.ctx = null;
    this.voices = [];
    this.isSpeaking = false;
    this.lastSpeakEndedAt = 0;
    this.onSpeakingChange = null;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this._loadVoices();
      window.speechSynthesis.addEventListener?.('voiceschanged', () => this._loadVoices());
    }
  }

  _loadVoices() {
    try {
      this.voices = window.speechSynthesis.getVoices() || [];
    } catch {
      this.voices = [];
    }
  }

  _ensureCtx() {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  unlock() {
    this._ensureCtx();
  }

  _tone(freq, startOffset, duration, type = 'sine', volume = 0.22) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
      gain.gain.exponentialRampToValueAtTime(volume, ctx.currentTime + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + startOffset);
      osc.stop(ctx.currentTime + startOffset + duration + 0.02);
    } catch {
      // ignore audio context errors
    }
  }

  playChime(kind = 'point', enabled = true) {
    if (!enabled) return;
    if (kind === 'point') {
      this._tone(660, 0, 0.11, 'triangle', 0.25);
      this._tone(880, 0.09, 0.16, 'triangle', 0.25);
    } else if (kind === 'set_won') {
      this._tone(523.25, 0, 0.14, 'triangle', 0.26);
      this._tone(659.25, 0.12, 0.14, 'triangle', 0.26);
      this._tone(783.99, 0.24, 0.26, 'triangle', 0.28);
    } else if (kind === 'match_won') {
      this._tone(523.25, 0, 0.14, 'triangle', 0.28);
      this._tone(659.25, 0.12, 0.14, 'triangle', 0.28);
      this._tone(783.99, 0.24, 0.16, 'triangle', 0.28);
      this._tone(1046.5, 0.38, 0.42, 'triangle', 0.3);
    } else if (kind === 'undo') {
      this._tone(520, 0, 0.1, 'sine', 0.2);
      this._tone(360, 0.09, 0.15, 'sine', 0.2);
    } else if (kind === 'ignored') {
      this._tone(240, 0, 0.1, 'sine', 0.12);
    } else if (kind === 'listening_on') {
      this._tone(587.33, 0, 0.09, 'sine', 0.16);
      this._tone(880, 0.08, 0.12, 'sine', 0.16);
    } else if (kind === 'listening_off') {
      this._tone(520, 0, 0.09, 'sine', 0.14);
      this._tone(392, 0.08, 0.12, 'sine', 0.14);
    }
  }

  pickVoice(language = 'en-IN') {
    if (!this.voices.length) this._loadVoices();
    const target = String(language).toLowerCase();
    const exact = this.voices.find((v) => v.lang.toLowerCase() === target);
    if (exact) return exact;
    const prefix = target.split('-')[0];
    const langMatch = this.voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
    if (langMatch) return langMatch;
    if (prefix === 'mr') {
      return (
        this.voices.find((v) => v.lang.toLowerCase() === 'hi-in') ||
        this.voices.find((v) => v.lang.toLowerCase().startsWith('hi-')) ||
        null
      );
    }
    if (prefix === 'en') {
      return this.voices.find((v) => v.lang.toLowerCase().startsWith('en-')) || null;
    }
    return null;
  }

  getSpeechSupportInfo(language = 'en-IN') {
    const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
    if (!supported) {
      return { supported: false, hasMatchingVoice: false, voiceName: '' };
    }
    const v = this.pickVoice(language);
    return {
      supported: true,
      hasMatchingVoice: Boolean(v),
      voiceName: v ? `${v.name} (${v.lang})` : 'System default',
      totalVoices: this.voices.length,
    };
  }

  speak(text, { language = 'en-IN', rate = 1.0, enabled = true, echoGuardMs = 600 } = {}) {
    if (!enabled || !text) return Promise.resolve(false);
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = language;
        utter.rate = Math.min(1.4, Math.max(0.75, Number(rate) || 1.0));
        utter.volume = 1.0;

        const chosen = this.pickVoice(language);
        if (chosen) utter.voice = chosen;

        let settled = false;
        const finish = (ok) => {
          if (settled) return;
          settled = true;
          this.isSpeaking = false;
          this.lastSpeakEndedAt = Date.now();
          this.onSpeakingChange?.(false, echoGuardMs);
          resolve(ok);
        };

        // Safety timer in case Android Chrome never fires onend
        const safetyMs = Math.min(8000, Math.max(2500, text.length * 110));
        const timer = setTimeout(() => finish(true), safetyMs);

        utter.onstart = () => {
          this.isSpeaking = true;
          this.onSpeakingChange?.(true, echoGuardMs);
        };
        utter.onend = () => {
          clearTimeout(timer);
          finish(true);
        };
        utter.onerror = () => {
          clearTimeout(timer);
          finish(false);
        };

        this.isSpeaking = true;
        this.onSpeakingChange?.(true, echoGuardMs);
        window.speechSynthesis.speak(utter);
      } catch {
        this.isSpeaking = false;
        this.lastSpeakEndedAt = Date.now();
        this.onSpeakingChange?.(false, echoGuardMs);
        resolve(false);
      }
    });
  }
}

export const audioFeedback = new AudioFeedback();
