/*
 * JUJUTSU: AWAKENING — 절차적 공간감 효과음 (Web Audio API)
 * ============================================================
 * 외부 음원 파일 없이 오실레이터 + 노이즈 버퍼 + 필터 + 컨볼루션 리버브로
 * 모든 기술음을 실시간 합성합니다. (무료, 용량 0)
 */

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.reverbBus = null;
    this.noiseBuffer = null;
    this.enabled = true;
    this.volume = 0.75;
    this._activeDrones = new Set();
    this._lastPlay = 0;
  }

  /** 사용자 제스처(버튼 클릭) 안에서 호출해야 iOS Safari에서 소리가 활성화됩니다. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? this.volume : 0;

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 24;
      comp.ratio.value = 8;
      comp.attack.value = 0.004;
      comp.release.value = 0.25;

      this.master.connect(comp);
      comp.connect(this.ctx.destination);

      // 2.4초 잔향 임펄스 (절차 생성) → 공간감
      const len = Math.floor(this.ctx.sampleRate * 2.4);
      const impulse = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = impulse.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const t = i / len;
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6) * (i < 400 ? i / 400 : 1);
        }
      }
      const conv = this.ctx.createConvolver();
      conv.buffer = impulse;
      this.reverbBus = this.ctx.createGain();
      this.reverbBus.gain.value = 0.32;
      this.reverbBus.connect(conv);
      conv.connect(this.master);

      // 2초 화이트 노이즈 버퍼
      const nLen = Math.floor(this.ctx.sampleRate * 2);
      this.noiseBuffer = this.ctx.createBuffer(1, nLen, this.ctx.sampleRate);
      const nd = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < nLen; i++) nd[i] = Math.random() * 2 - 1;
    } catch (e) {
      console.warn('[Audio] 초기화 실패:', e);
      this.ctx = null;
    }
  }

  setEnabled(v) {
    this.enabled = !!v;
    if (this.master) this.master.gain.value = this.enabled ? this.volume : 0;
  }

  setVolume(v) {
    this.volume = clamp(v, 0, 1);
    if (this.master && this.enabled) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running' && this.enabled; }

  /* ----------------------- 저수준 헬퍼 ----------------------- */

  _t0(offset = 0) { return this.ctx.currentTime + offset; }

  _out(node, gain = 1, send = 0.25) {
    const g = this.ctx.createGain();
    g.gain.value = gain;
    node.connect(g);
    g.connect(this.master);
    if (send > 0 && this.reverbBus) {
      const s = this.ctx.createGain();
      s.gain.value = send;
      g.connect(s);
      s.connect(this.reverbBus);
    }
    return g;
  }

  /** 오실레이터 톤 (주파수 스윕 + 엔벨로프) */
  _tone({ type = 'sine', f0 = 440, f1 = null, dur = 0.5, gain = 0.3, attack = 0.01,
          offset = 0, curve = 'exp', send = 0.3, pan = 0, filter = null, detune = 0 }) {
    if (!this.ctx) return;
    const t = this._t0(offset);
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(1, f0), t);
    if (detune) osc.detune.value = detune;
    if (f1 !== null) {
      const target = Math.max(1, f1);
      if (curve === 'exp') osc.frequency.exponentialRampToValueAtTime(target, t + dur);
      else osc.frequency.linearRampToValueAtTime(target, t + dur);
    }

    // 신호 경로: osc → (filter) → gain(엔벨로프) → (pan) → master + reverb send
    let tail = osc;
    let bq = null;
    if (filter) {
      bq = this.ctx.createBiquadFilter();
      bq.type = filter.type || 'lowpass';
      bq.frequency.setValueAtTime(filter.f0 || 1200, t);
      if (filter.f1) bq.frequency.exponentialRampToValueAtTime(Math.max(20, filter.f1), t + dur);
      bq.Q.value = filter.q ?? 1;
      tail.connect(bq);
      tail = bq;
    }

    const g = this.ctx.createGain();
    const a = Math.min(attack, dur * 0.9);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + Math.max(a, 0.002));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    tail.connect(g);

    let out = g;
    let panner = null;
    if (pan && this.ctx.createStereoPanner) {
      panner = this.ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -1, 1);
      g.connect(panner);
      out = panner;
    }
    out.connect(this.master);
    let sendGain = null;
    if (send > 0 && this.reverbBus) {
      sendGain = this.ctx.createGain();
      sendGain.gain.value = send;
      out.connect(sendGain);
      sendGain.connect(this.reverbBus);
    }

    osc.start(t);
    osc.stop(t + dur + 0.05);
    osc.onended = () => {
      try { out.disconnect(); } catch (e) { /* noop */ }
      try { g.disconnect(); } catch (e) { /* noop */ }
      try { if (bq) bq.disconnect(); } catch (e) { /* noop */ }
      try { if (sendGain) sendGain.disconnect(); } catch (e) { /* noop */ }
    };
  }

  /** 노이즈 버스트 (필터 스윕 + 엔벨로프) */
  _noise({ dur = 0.4, gain = 0.3, type = 'lowpass', f0 = 1200, f1 = null, q = 0.8,
           attack = 0.005, offset = 0, send = 0.3, pan = 0, playbackRate = 1 }) {
    if (!this.ctx || !this.noiseBuffer) return;
    const t = this._t0(offset);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.playbackRate.value = playbackRate;
    const bq = this.ctx.createBiquadFilter();
    bq.type = type;
    bq.frequency.setValueAtTime(Math.max(20, f0), t);
    if (f1 !== null) bq.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    bq.Q.value = q;
    const g = this.ctx.createGain();
    const a = Math.min(attack, dur * 0.9);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bq);
    bq.connect(g);
    let last = g;
    if (pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      g.connect(p);
      last = p;
    }
    last.connect(this.master);
    if (send > 0 && this.reverbBus) {
      const s = this.ctx.createGain();
      s.gain.value = send;
      last.connect(s);
      s.connect(this.reverbBus);
    }
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
    src.onended = () => { try { last.disconnect(); } catch (e) { /* noop */ } };
  }

  /* ----------------------- 기술별 패턴 ----------------------- */

  /** sound: { pattern, dur } 를 받아 해당 효과음을 재생. 도메인은 { stop } 핸들을 반환 */
  play(sound) {
    if (!this.ctx || !this.enabled) return null;
    const pattern = typeof sound === 'string' ? sound : (sound && sound.pattern) || 'boom';
    const dur = (sound && sound.dur) || 1;
    switch (pattern) {
      case 'infinity': return this._infinity(dur);
      case 'blue': this._blue(); break;
      case 'red': this._red(); break;
      case 'purple': this._purple(); break;
      case 'void': return this._void(dur);
      case 'dismantle': this._slashes(3, 0.035, 0.24); break;
      case 'cleave': this._slashes(6, 0.085, 0.3, true); break;
      case 'fuga': this._fuga(); break;
      case 'shrine': return this._shrine(dur);
      case 'boom': this._boom(1.0, 0.55); break;
      default: this._boom(1, 0.4);
    }
    return null;
  }

  _infinity(dur = 2.5) {
    this._tone({ type: 'sine', f0: 220, f1: 226, dur, gain: 0.12, attack: 0.25, send: 0.6 });
    this._tone({ type: 'sine', f0: 331, f1: 329, dur, gain: 0.07, attack: 0.35, send: 0.6, detune: 8 });
    this._tone({ type: 'sine', f0: 660, f1: 659, dur: dur * 0.8, gain: 0.025, attack: 0.4, send: 0.8 });
    this._noise({ dur: dur * 0.9, gain: 0.035, type: 'highpass', f0: 3200, q: 0.6, attack: 0.3, send: 0.5 });
    // 천천히 흔들리는 맥동
    for (let i = 0; i < 3; i++) {
      this._tone({ type: 'triangle', f0: 880, f1: 660, dur: 0.5, gain: 0.035, offset: 0.2 + i * 0.55, send: 0.8, pan: (i - 1) * 0.4 });
    }
    return null;
  }

  _blue() {
    // 0.65초 흡인 충전
    this._tone({ type: 'sawtooth', f0: 55, f1: 210, dur: 0.68, gain: 0.16, attack: 0.1, send: 0.35,
      filter: { type: 'lowpass', f0: 200, f1: 1800, q: 2 } });
    this._noise({ dur: 0.68, gain: 0.2, type: 'bandpass', f0: 400, f1: 2600, q: 1.4, attack: 0.45, send: 0.3 });
    // 뭉개지는 폭발
    this._boom(0.72, 0.6, { f0: 130, f1: 34, noiseF0: 900, noiseF1: 90, dur: 1.0 });
    this._tone({ type: 'sine', f0: 1200, f1: 180, dur: 0.5, gain: 0.07, offset: 0.68, send: 0.7 });
  }

  _red() {
    this._tone({ type: 'sawtooth', f0: 180, f1: 40, dur: 0.35, gain: 0.22, send: 0.35,
      filter: { type: 'lowpass', f0: 1600, f1: 120, q: 3 } });
    this._boom(0.0, 0.75, { f0: 115, f1: 28, noiseF0: 2200, noiseF1: 110, dur: 0.95 });
    this._tone({ type: 'square', f0: 420, f1: 70, dur: 0.28, gain: 0.1, send: 0.5 });
  }

  _purple() {
    // 0.5초 창+혁 융합, 0.95초 발사
    this._tone({ type: 'sine', f0: 300, f1: 900, dur: 0.9, gain: 0.07, attack: 0.3, send: 0.5 });
    this._tone({ type: 'sine', f0: 450, f1: 1350, dur: 0.9, gain: 0.035, attack: 0.3, send: 0.5 });
    this._tone({ type: 'sawtooth', f0: 46, f1: 160, dur: 0.95, gain: 0.18, attack: 0.3, send: 0.3,
      filter: { type: 'lowpass', f0: 180, f1: 2200, q: 3 } });
    this._boom(0.95, 0.85, { f0: 140, f1: 22, noiseF0: 3000, noiseF1: 80, dur: 1.5 });
    this._noise({ dur: 1.3, gain: 0.24, type: 'bandpass', f0: 1500, f1: 380, q: 0.9, offset: 0.95, attack: 0.03, send: 0.5 });
    this._tone({ type: 'sawtooth', f0: 70, f1: 52, dur: 1.3, gain: 0.12, offset: 0.95, send: 0.4,
      filter: { type: 'lowpass', f0: 500, f1: 200, q: 1.5 } });
  }

  _void(dur = 4.0) {
    const t = this._t0();
    const nodes = [];
    const start = t;
    const stopAt = t + dur;
    // 깊은 저주파 드론
    const make = (type, freq, gain, lf, q) => {
      const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = freq;
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lf; f.Q.value = q;
      const g = this.ctx.createGain(); g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(gain, start + 0.9);
      g.gain.setValueAtTime(gain, stopAt - 1.2);
      g.gain.exponentialRampToValueAtTime(0.0001, stopAt);
      o.connect(f); f.connect(g); g.connect(this.master);
      if (this.reverbBus) { const s = this.ctx.createGain(); s.gain.value = 0.5; g.connect(s); s.connect(this.reverbBus); }
      o.start(start); o.stop(stopAt + 0.1);
      nodes.push({ o, f, g });
      return o;
    };
    make('sawtooth', 43, 0.16, 190, 2.5);
    make('sawtooth', 43.7, 0.14, 170, 2.5);
    make('sine', 86, 0.12, 400, 1);
    make('triangle', 129.5, 0.05, 700, 1);
    // 우주적 반짝임
    const shimmer = make('sine', 880, 0.025, 2400, 1);
    const lfo = this.ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 0.18;
    const lfoG = this.ctx.createGain(); lfoG.gain.value = 0.02;
    lfo.connect(lfoG); lfoG.connect(shimmer.frequency);
    lfo.start(start); lfo.stop(stopAt + 0.1);
    // 개방감 스웰
    this._noise({ dur: 2.2, gain: 0.09, type: 'bandpass', f0: 300, f1: 2800, q: 0.6, attack: 1.0, send: 0.8 });
    this._tone({ type: 'sine', f0: 55, f1: 110, dur: 1.4, gain: 0.2, attack: 0.5, send: 0.5 });
    const handle = {
      stop: () => {
        try {
          const now = this.ctx.currentTime;
          for (const n of nodes) {
            n.g.gain.cancelScheduledValues(now);
            n.g.gain.setTargetAtTime(0.0001, now, 0.35);
            n.o.stop(now + 1.6);
          }
          lfo.stop(now + 1.6);
        } catch (e) { /* noop */ }
      }
    };
    this._activeDrones.add(handle);
    return handle;
  }

  _shrine(dur = 4.0) {
    const t = this._t0();
    const nodes = [];
    const stopAt = t + dur;
    const make = (type, freq, gain, lf, q) => {
      const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = freq;
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lf; f.Q.value = q;
      const g = this.ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain, t + 0.5);
      g.gain.setValueAtTime(gain, stopAt - 1.0);
      g.gain.exponentialRampToValueAtTime(0.0001, stopAt);
      o.connect(f); f.connect(g); g.connect(this.master);
      if (this.reverbBus) { const s = this.ctx.createGain(); s.gain.value = 0.45; g.connect(s); s.connect(this.reverbBus); }
      o.start(t); o.stop(stopAt + 0.1);
      nodes.push({ o, f, g });
    };
    make('sawtooth', 36, 0.2, 150, 2);
    make('sawtooth', 72.4, 0.1, 240, 2);
    make('square', 108, 0.035, 500, 1);
    make('sine', 182, 0.05, 900, 1);
    // 신사 강림의 종소리 (비화성 배음)
    [130.8, 196, 261.6, 392].forEach((f, i) => {
      this._tone({ type: 'sine', f0: f, f1: f * 0.985, dur: 3.2, gain: 0.09 / (i + 1), attack: 0.005, send: 0.9 });
    });
    this._boom(0.0, 0.5, { f0: 90, f1: 24, noiseF0: 500, noiseF1: 60, dur: 1.6 });
    const handle = {
      stop: () => {
        try {
          const now = this.ctx.currentTime;
          for (const n of nodes) {
            n.g.gain.cancelScheduledValues(now);
            n.g.gain.setTargetAtTime(0.0001, now, 0.3);
            n.o.stop(now + 1.4);
          }
        } catch (e) { /* noop */ }
      }
    };
    this._activeDrones.add(handle);
    return handle;
  }

  _fuga() {
    // 활시위 당기기 (0.8초) → 발사 → 착탄 폭발 (기술 시스템에서 착탄 시 play('boom') 호출)
    this._noise({ dur: 0.8, gain: 0.12, type: 'bandpass', f0: 220, f1: 1400, q: 3, attack: 0.6, send: 0.4 });
    this._tone({ type: 'sawtooth', f0: 70, f1: 190, dur: 0.8, gain: 0.09, attack: 0.4, send: 0.4,
      filter: { type: 'lowpass', f0: 300, f1: 1500, q: 2 } });
    // 활시위 튕김
    this._tone({ type: 'triangle', f0: 520, f1: 110, dur: 0.25, gain: 0.16, offset: 0.8, send: 0.6 });
    this._noise({ dur: 0.35, gain: 0.20, type: 'highpass', f0: 1800, f1: 500, q: 0.6, offset: 0.8, send: 0.4 });
  }

  _slashes(count = 3, spacing = 0.04, gain = 0.24, low = false) {
    for (let i = 0; i < count; i++) {
      const off = i * spacing + (Math.random() * 0.012);
      const pitch = 0.85 + Math.random() * 0.4;
      this._noise({ dur: 0.16, gain, type: 'bandpass', f0: 3600 * pitch, f1: 700 * pitch, q: 2.4, offset: off, send: 0.35, pan: (Math.random() * 2 - 1) * 0.55 });
      this._tone({ type: 'triangle', f0: 1900 * pitch, f1: 420 * pitch, dur: 0.11, gain: gain * 0.35, offset: off, send: 0.5, pan: (Math.random() * 2 - 1) * 0.4 });
      if (low) this._tone({ type: 'sine', f0: 95, f1: 50, dur: 0.14, gain: 0.14, offset: off, send: 0.2 });
    }
  }

  /** 영역전개 연속 참격 틱 (복마어주자) */
  slash(pitch = 1) {
    if (!this.ctx || !this.enabled) return;
    const p = pitch * (0.8 + Math.random() * 0.5);
    this._noise({ dur: 0.14, gain: 0.20, type: 'bandpass', f0: 4200 * p, f1: 650 * p, q: 2.6, send: 0.35, pan: (Math.random() * 2 - 1) * 0.7 });
    this._tone({ type: 'triangle', f0: 2300 * p, f1: 480 * p, dur: 0.1, gain: 0.07, send: 0.5, pan: (Math.random() * 2 - 1) * 0.6 });
  }

  /** 파괴음 — 붕괴/폭발 (강도 0~1) */
  _boom(offset = 0, gain = 0.6, opts = {}) {
    const f0 = opts.f0 ?? 120;
    const f1 = opts.f1 ?? 30;
    const dur = opts.dur ?? 1.0;
    const nF0 = opts.noiseF0 ?? 1400;
    const nF1 = opts.noiseF1 ?? 90;
    this._tone({ type: 'sine', f0, f1, dur: dur * 0.7, gain: gain * 0.6, offset, attack: 0.005, send: 0.35 });
    this._noise({ dur, gain, type: 'lowpass', f0: nF0, f1: nF1, q: 0.7, offset, attack: 0.004, send: 0.45 });
    this._noise({ dur: dur * 0.45, gain: gain * 0.35, type: 'bandpass', f0: nF0 * 1.8, f1: nF0 * 0.4, q: 0.9, offset, attack: 0.003, send: 0.3 });
  }

  boom(strength = 1, opts = {}) {
    if (!this.ctx || !this.enabled) return;
    const g = clamp(strength, 0.15, 1.2);
    this._boom(0, 0.55 * g, {
      f0: opts.f0 ?? 110,
      f1: opts.f1 ?? 28,
      dur: (opts.dur ?? 1.1) * (0.7 + g * 0.5),
      noiseF0: opts.noiseF0 ?? 1600 * g,
      noiseF1: opts.noiseF1 ?? 80
    });
  }

  /** 건물 붕괴 굉음 */
  collapse() {
    if (!this.ctx || !this.enabled) return;
    this._noise({ dur: 1.1, gain: 0.32, type: 'lowpass', f0: 520, f1: 70, q: 0.8, attack: 0.03, send: 0.5 });
    this._tone({ type: 'sine', f0: 62, f1: 28, dur: 0.9, gain: 0.22, attack: 0.02, send: 0.35 });
    for (let i = 0; i < 3; i++) {
      this._noise({ dur: 0.22, gain: 0.12, type: 'bandpass', f0: 900 - i * 180, f1: 300, q: 1.2, offset: 0.12 + i * 0.16, send: 0.4 });
    }
  }

  /** 주령 소환 포탈 */
  portal() {
    if (!this.ctx || !this.enabled) return;
    this._tone({ type: 'sawtooth', f0: 180, f1: 40, dur: 0.9, gain: 0.18, attack: 0.05, send: 0.6,
      filter: { type: 'lowpass', f0: 1200, f1: 160, q: 3 } });
    this._noise({ dur: 0.8, gain: 0.2, type: 'bandpass', f0: 1800, f1: 180, q: 1.2, attack: 0.2, send: 0.6 });
    this._tone({ type: 'sine', f0: 70, f1: 35, dur: 0.8, gain: 0.25, attack: 0.1, send: 0.4 });
  }

  /** 주령 피격 / 분쇄 */
  hit(strength = 1) {
    if (!this.ctx || !this.enabled) return;
    this._noise({ dur: 0.22, gain: 0.3 * strength, type: 'bandpass', f0: 900, f1: 200, q: 1.2, send: 0.4 });
    this._tone({ type: 'sine', f0: 150, f1: 45, dur: 0.25, gain: 0.26 * strength, send: 0.3 });
  }

  /** 주령 투사체 발사 */
  bossShot() {
    if (!this.ctx || !this.enabled) return;
    this._tone({ type: 'sawtooth', f0: 260, f1: 90, dur: 0.3, gain: 0.1, send: 0.5,
      filter: { type: 'lowpass', f0: 900, f1: 200, q: 2 } });
    this._noise({ dur: 0.25, gain: 0.12, type: 'bandpass', f0: 1200, f1: 300, q: 1.5, send: 0.4 });
  }

  /** 무하한이 공격을 튕겨냄 */
  deflect() {
    if (!this.ctx || !this.enabled) return;
    this._tone({ type: 'sine', f0: 700, f1: 1400, dur: 0.22, gain: 0.14, send: 0.8 });
    this._tone({ type: 'sine', f0: 1050, f1: 2100, dur: 0.18, gain: 0.07, offset: 0.02, send: 0.8 });
  }

  /** 짧은 UI 클릭 */
  ui() {
    if (!this.ctx || !this.enabled) return;
    this._tone({ type: 'sine', f0: 660, f1: 880, dur: 0.07, gain: 0.08, send: 0.15 });
  }

  stopAll() {
    for (const h of this._activeDrones) { try { h.stop(); } catch (e) { /* noop */ } }
    this._activeDrones.clear();
  }
}
