// Every sound is synthesized with WebAudio: tiny, license-free, and nothing to download.
const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);

export class Sounds {
  constructor() { this.ctx = null; this.s = null; this.customBuf = null; this.customKey = ''; this.idleTimer = null; this.quietAt = 0; }

  setSettings(settings) { this.s = settings; }

  ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'playback' });
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.value = this.s?.sounds?.volume ?? 0.6;
    this.keepAwake(4);
    return this.ctx;
  }

  /** A running AudioContext keeps an audio thread busy even in silence: suspend it once the
   *  last sound is over (sec: how long the sound being started may last). */
  keepAwake(sec) {
    this.quietAt = Math.max(this.quietAt, performance.now() + sec * 1000);
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { if (this.ctx?.state === 'running') this.ctx.suspend().catch(() => {}); }, this.quietAt - performance.now() + 500);
  }

  quietNow() {
    const q = this.s?.sounds?.quietHours;
    if (!q?.enabled) return false;
    const m = (t) => { const [h, mi] = String(t).split(':').map(Number); return h * 60 + (mi || 0); };
    const d = new Date(); const now = d.getHours() * 60 + d.getMinutes(); const a = m(q.from), b = m(q.to);
    return a <= b ? now >= a && now < b : now >= a || now < b;
  }

  allowed(event, force) {
    if (force) return true;
    const s = this.s?.sounds;
    if (!s?.enabled || this.quietNow()) return false;
    return !event || s.events?.[event] !== false;
  }

  tone({ f = 440, to, dur = 0.15, type = 'sine', vol = 0.3, at = 0, attack = 0.01, vibrato = 0, vibRate = 8, filter }) {
    const c = this.ctx, t0 = c.currentTime + at;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    if (vibrato) {
      const l = c.createOscillator(), lg = c.createGain();
      l.frequency.value = vibRate; lg.gain.value = vibrato; l.connect(lg).connect(o.frequency); l.start(t0); l.stop(t0 + dur + 0.05);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = o.connect(g);
    if (filter) { const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = filter; node = g.connect(fl); fl.connect(this.master); }
    else g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  bell(f, at = 0, vol = 0.22, dur = 0.9) {
    this.tone({ f, dur, vol, at, attack: 0.005 });
    this.tone({ f: f * 2.01, dur: dur * 0.6, vol: vol * 0.35, at, attack: 0.005 });
    this.tone({ f: f * 3.02, dur: dur * 0.35, vol: vol * 0.15, at, attack: 0.005 });
  }

  noise({ dur = 0.3, vol = 0.2, at = 0, from = 400, to = 2000, q = 1, type = 'bandpass' }) {
    const c = this.ctx, t0 = c.currentTime + at;
    const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
    const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(from, t0); f.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + dur * 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master); src.start(t0); src.stop(t0 + dur);
  }

  async loadCustom(bytes, key) {
    this.ensure();
    if (!bytes) { this.customBuf = null; return; }
    if (key === this.customKey && this.customBuf) return;
    try { this.customBuf = await this.ctx.decodeAudioData(bytes.buffer.slice(0)); this.customKey = key; } catch { this.customBuf = null; }
  }

  playBuffer(buf, rate = 1) {
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate;
    src.connect(this.master); src.start();
    this.keepAwake(buf.duration / rate + 0.5);
  }

  /** name -> one of the synthesized sounds. event gates it against the per-event toggles. */
  play(name, { force = false } = {}) {
    const EVENT = { boop: 'click', giggle: 'click', squeak: 'pet', purr: 'pet', dizzy: 'dizzy', yawn: 'sleep', snore: 'sleep', taskDone: 'taskDone', error: 'error', approval: 'approval', reminder: 'taskDone' };
    if (!this.allowed(EVENT[name], force)) return;
    this.ensure();
    switch (name) {
      case 'boop': this.tone({ f: 520, to: 780, dur: 0.11, vol: 0.28 }); break;
      case 'pop': this.tone({ f: 320, to: 900, dur: 0.07, vol: 0.25 }); break;
      case 'giggle': [0, 0.09, 0.18].forEach((at, i) => this.tone({ f: 720 + i * 170, to: 900 + i * 200, dur: 0.07, vol: 0.2, at, type: 'triangle' })); break;
      case 'squeak': this.tone({ f: 900, to: 1350, dur: 0.1, vol: 0.18 }); this.tone({ f: 1300, to: 1000, dur: 0.12, vol: 0.14, at: 0.1 }); break;
      case 'purr': this.tone({ f: 46, dur: 0.9, vol: 0.18, type: 'sawtooth', vibrato: 6, vibRate: 22, filter: 380, attack: 0.15 }); break;
      case 'yawn': this.tone({ f: 620, to: 230, dur: 0.75, vol: 0.18, type: 'triangle', vibrato: 14, vibRate: 6, attack: 0.08 }); break;
      case 'snore': this.noise({ dur: 1.1, vol: 0.06, from: 180, to: 420, q: 2, type: 'lowpass' }); break;
      case 'dizzy': this.tone({ f: 980, to: 260, dur: 1.0, vol: 0.18, vibrato: 60, vibRate: 11, type: 'triangle' }); break;
      case 'land': this.tone({ f: 140, to: 55, dur: 0.14, vol: 0.35 }); break;
      case 'whoosh': this.noise({ dur: 0.35, vol: 0.12, from: 600, to: 3000, q: 0.8 }); break;
      case 'blow': this.noise({ dur: 0.42, vol: 0.08, from: 1100, to: 450, q: 0.7, type: 'lowpass' }); break;
      case 'sip': this.noise({ dur: 0.26, vol: 0.09, from: 650, to: 2600, q: 3 }); this.noise({ dur: 0.16, vol: 0.06, at: 0.3, from: 900, to: 2300, q: 3 }); break;
      case 'sigh': this.tone({ f: 560, to: 350, dur: 0.7, vol: 0.13, type: 'triangle', vibrato: 8, vibRate: 5, attack: 0.08 }); break;
      case 'munch': [0, 0.16, 0.32].forEach(at => this.noise({ dur: 0.08, vol: 0.12, at, from: 1200, to: 2500, q: 2 })); break;
      case 'approval': this.tone({ f: 520, to: 560, dur: 0.12, vol: 0.2, type: 'triangle' }); this.tone({ f: 620, to: 820, dur: 0.18, vol: 0.2, at: 0.13, type: 'triangle' }); break;
      case 'error': this.tone({ f: 520, dur: 0.18, vol: 0.18, type: 'square', filter: 1200 }); this.tone({ f: 390, dur: 0.32, vol: 0.18, at: 0.2, type: 'square', filter: 1000 }); break;
      case 'reminder': this.bell(NOTE(88), 0); this.bell(NOTE(84), 0.25); this.bell(NOTE(88), 0.5); break;
      case 'taskDone': {
        const mode = this.s?.sounds?.taskDone || 'tada';
        if (mode === 'custom' && this.customBuf) this.playBuffer(this.customBuf);
        else if (mode === 'chime') { this.bell(NOTE(88), 0); this.bell(NOTE(93), 0.18, 0.2, 1.2); }
        else if (mode === 'bell') this.bell(NOTE(84), 0, 0.28, 1.4);
        else { [84, 88, 91].forEach((n, i) => this.tone({ f: NOTE(n), dur: 0.16, vol: 0.2, at: i * 0.09, type: 'triangle' })); this.bell(NOTE(96), 0.28, 0.22, 1.1); }
        break;
      }
      default: break;
    }
  }

  /** Cute "panda speech": one blip per syllable-ish chunk of text. Returns duration in ms. */
  babble(text, { force = false } = {}) {
    if (!this.s?.sounds?.babble && !force) return 0;
    if (!this.allowed(null, force)) return 0;
    this.ensure();
    const pitch = this.s?.sounds?.babblePitch ?? 1;
    const chars = [...String(text).toLowerCase()].filter(ch => /[\p{L}\p{N}\s.,!?]/u.test(ch)).slice(0, 90);
    let at = 0;
    for (let i = 0; i < chars.length; i += 2) {
      const ch = chars[i];
      if (/\s/.test(ch)) { at += 0.03; continue; }
      if (/[.!?,]/.test(ch)) { at += 0.12; continue; }
      const code = ch.codePointAt(0);
      const vowel = /[aeıioöuü]/.test(ch);
      const f = (480 + (code % 9) * 38) * pitch * (vowel ? 1.12 : 1);
      this.tone({ f, to: f * (vowel ? 1.18 : 0.92), dur: vowel ? 0.075 : 0.055, vol: 0.13, at, type: 'triangle', attack: 0.006 });
      at += vowel ? 0.085 : 0.065;
    }
    return Math.round(at * 1000);
  }
}
