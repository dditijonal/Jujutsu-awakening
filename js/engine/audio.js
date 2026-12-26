/*
 * JUJUTSU: AWAKENING — 절차적 공간감 효과음 (Web Audio API) · v2.0.0
 * ============================================================
 * 외부 음원 파일 없이 오실레이터 + 노이즈 버퍼 + 필터 + 컨볼루션 리버브로
 * 모든 기술음을 실시간 합성합니다. (무료, 용량 0)
 *
 * v2.0.0 — 모든 기술음을 다층 레이어로 재설계:
 *   서브베이스 킥 + 필터드 노이즈 크랙/폭발 + 피치 스윕 + 스테레오 공간감(패너)
 *   + 컨볼루션 리버브 + 파편 붕괴음 + 영역전개 저주파 공명 드론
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
      comp.threshold.value = -12;
      comp.knee.value = 22;
      comp.ratio.value = 9;
      comp.attack.value = 0.003;
      comp.release.value = 0.22;

      // 살짝 따뜻하게: 로우쉘프
      const shelf = this.ctx.createBiquadFilter();
      shelf.type = 'lowshelf';
      shelf.frequency.value = 140;
      shelf.gain.value = 3.5;

      this.master.connect(shelf);
      shelf.connect(comp);
      comp.connect(this.ctx.destination);

      // 3.2초 스테레오 잔향 임펄스 (초기 반사 + 감쇠) → 콘서트홀 같은 공간감
      const sr = this.ctx.sampleRate;
      const len = Math.floor(sr * 3.2);
      const impulse = this.ctx.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = impulse.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const t = i / len;
          const decay = Math.pow(1 - t, 2.4);
          let v = (Math.random() * 2 - 1) * decay;
          // 초기 반사(짧은 지연 스파이크)
          if (i > sr * (0.011 + ch * 0.004) && i < sr * 0.014) v += 0.55;
          if (i > sr * 0.027 && i < sr * 0.030) v -= 0.35;
          if (i > sr * 0.043 && i < sr * 0.046) v += 0.22;
          d[i] = v * (i < 300 ? i / 300 : 1);
        }
      }
      const conv = this.ctx.createConvolver();
      conv.buffer = impulse;
      const pre = this.ctx.createDelay(0.1);
      pre.delayTime.value = 0.018;
      this.reverbBus = this.ctx.createGain();
      this.reverbBus.gain.value = 0.36;
      this.reverbBus.connect(pre);
      pre.connect(conv);
      conv.connect(this.master);

      // 2초 화이트 노이즈 버퍼
      const nLen = Math.floor(sr * 2);
      this.noiseBuffer = this.ctx.createBuffer(1, nLen, sr);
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
    if (pan && this.ctx.createStereoPanner) {
      const panner = this.ctx.createStereoPanner();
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
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + Math.max(a, 0.002));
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

  /* ----------------------- v2 다층 레이어 헬퍼 ----------------------- */

  /** 서브베이스 킥: 깊은 사인 드롭 + 중역 펀치(트라이앵글) */
  _sub(offset = 0, gain = 0.6, f0 = 92, f1 = 26, dur = 0.9) {
    this._tone({ type: 'sine', f0, f1, dur, gain, attack: 0.004, offset, send: 0.28 });
    this._tone({ type: 'triangle', f0: f0 * 2.4, f1: f1 * 2.2, dur: dur * 0.32, gain: gain * 0.42, attack: 0.002, offset, send: 0.25 });
    this._tone({ type: 'square', f0: f0 * 0.55, f1: f1 * 0.7, dur: dur * 0.45, gain: gain * 0.18, attack: 0.002, offset, send: 0.2,
      filter: { type: 'lowpass', f0: 220, f1: 70, q: 1.2 } });
  }

  /** 크랙/파열 트랜지언트: 밴드패스 노이즈 짧은 파열 */
  _crack(offset = 0, gain = 0.35, f0 = 2600, q = 1.4, dur = 0.14, pan = 0) {
    this._noise({ dur, gain, type: 'bandpass', f0, f1: f0 * 0.28, q, offset, attack: 0.002, send: 0.4, pan });
    this._noise({ dur: dur * 1.9, gain: gain * 0.5, type: 'highpass', f0: f0 * 1.2, f1: f0 * 0.3, q: 0.7, offset: offset + 0.006, attack: 0.002, send: 0.35, pan });
  }

  /** 파편 붕괴음: 여러 개의 짧은 자갈/콘크리트 부딪힘 버스트 */
  _debris(offset = 0, gain = 0.22, count = 5, spread = 0.9) {
    for (let i = 0; i < count; i++) {
      const off = offset + Math.random() * spread;
      const f = 320 + Math.random() * 900;
      this._noise({ dur: 0.09 + Math.random() * 0.14, gain: gain * (0.5 + Math.random() * 0.6), type: 'bandpass', f0: f, f1: f * 0.45, q: 1.6, offset: off, attack: 0.003, send: 0.35, pan: (Math.random() * 2 - 1) * 0.7 });
      if (Math.random() < 0.4) this._tone({ type: 'triangle', f0: 110 + Math.random() * 140, f1: 50, dur: 0.1, gain: gain * 0.5, offset: off, send: 0.25, pan: (Math.random() * 2 - 1) * 0.5 });
    }
  }

  /** 저주파 공명 드론 (영역전개) */
  _drone(dur, layers, { attack = 0.8, release = 1.2, send = 0.5, master = 1 } = {}) {
    const nodes = [];
    const start = this.ctx.currentTime;
    const stopAt = start + dur;
    for (const L of layers) {
      const o = this.ctx.createOscillator();
      o.type = L.type || 'sawtooth';
      o.frequency.value = L.freq;
      if (L.detune) o.detune.value = L.detune;
      const f = this.ctx.createBiquadFilter();
      f.type = L.filter || 'lowpass';
      f.frequency.value = L.lf || 220;
      f.Q.value = L.q ?? 1.5;
      const g = this.ctx.createGain();
      const gv = (L.gain || 0.1) * master;
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(gv, start + attack);
      g.gain.setValueAtTime(gv, Math.max(start + attack + 0.01, stopAt - release));
      g.gain.exponentialRampToValueAtTime(0.0001, stopAt);
      o.connect(f); f.connect(g); g.connect(this.master);
      if (send > 0 && this.reverbBus) {
        const s = this.ctx.createGain(); s.gain.value = send; g.connect(s); s.connect(this.reverbBus);
      }
      // 서브 베팅 LFO (살아 숨쉬는 저주파)
      let lfo = null;
      if (L.lfo) {
        lfo = this.ctx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.value = L.lfo;
        const lg = this.ctx.createGain();
        lg.gain.value = L.lfoDepth || 0.02;
        lfo.connect(lg); lg.connect(g.gain);
        lfo.start(start); lfo.stop(stopAt + 0.1);
      }
      o.start(start); o.stop(stopAt + 0.1);
      nodes.push({ o, f, g, lfo });
    }
    const handle = {
      stop: () => {
        try {
          const now = this.ctx.currentTime;
          for (const n of nodes) {
            n.g.gain.cancelScheduledValues(now);
            n.g.gain.setTargetAtTime(0.0001, now, 0.32);
            n.o.stop(now + 1.5);
            if (n.lfo) n.lfo.stop(now + 1.5);
          }
        } catch (e) { /* noop */ }
      }
    };
    this._activeDrones.add(handle);
    return handle;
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
      case 'dismantle': this._slashes(3, 0.035, 0.26, false, true); break;
      case 'cleave': this._slashes(6, 0.075, 0.34, true, false); break;
      case 'space': this._space(); break;
      case 'fuga': this._fuga(); break;
      case 'shrine': return this._shrine(dur);
      case 'boom': this._boom(0, 0.6, {}); break;
      default: this._boom(0, 0.45, {});
    }
    return null;
  }

  _infinity(dur = 2.5) {
    // 공간 장벽: 정적 드론 + 유리 같은 배음 + 은은한 맥동
    this._tone({ type: 'sine', f0: 220, f1: 226, dur, gain: 0.13, attack: 0.25, send: 0.6 });
    this._tone({ type: 'sine', f0: 331, f1: 329, dur, gain: 0.08, attack: 0.35, send: 0.6, detune: 8 });
    this._tone({ type: 'sine', f0: 660, f1: 659, dur: dur * 0.8, gain: 0.03, attack: 0.4, send: 0.8 });
    this._tone({ type: 'triangle', f0: 880, f1: 1320, dur: 0.5, gain: 0.05, attack: 0.02, send: 0.8 });
    this._sub(0, 0.22, 70, 48, dur * 0.65);
    this._noise({ dur: dur * 0.9, gain: 0.04, type: 'highpass', f0: 3200, q: 0.6, attack: 0.3, send: 0.5 });
    for (let i = 0; i < 4; i++) {
      this._tone({ type: 'triangle', f0: 880, f1: 660, dur: 0.5, gain: 0.04, offset: 0.2 + i * 0.5, send: 0.8, pan: (i - 1.5) * 0.35 });
    }
    return null;
  }

  _blue() {
    // 흡인 와류: 상승 스윕 + 소용돌이 사인 + 공기 빨림 → 뭉개지는 서브 폭발
    this._tone({ type: 'sawtooth', f0: 48, f1: 230, dur: 0.7, gain: 0.2, attack: 0.08, send: 0.35,
      filter: { type: 'lowpass', f0: 180, f1: 2000, q: 2.4 } });
    this._tone({ type: 'sine', f0: 160, f1: 620, dur: 0.7, gain: 0.09, attack: 0.2, send: 0.6, pan: -0.25 });
    this._tone({ type: 'sine', f0: 180, f1: 700, dur: 0.7, gain: 0.08, attack: 0.2, send: 0.6, pan: 0.25 });
    this._noise({ dur: 0.7, gain: 0.26, type: 'bandpass', f0: 300, f1: 2800, q: 1.6, attack: 0.5, send: 0.35 });
    // 뭉개짐: 서브 킥 + 크랙 + 파편
    this._sub(0.68, 0.8, 110, 28, 1.1);
    this._crack(0.68, 0.4, 1800, 1.1, 0.22, 0);
    this._noise({ dur: 1.0, gain: 0.3, type: 'lowpass', f0: 1600, f1: 80, q: 0.8, offset: 0.68, attack: 0.004, send: 0.5 });
    this._debris(0.8, 0.2, 6, 0.8);
    this._tone({ type: 'sine', f0: 1300, f1: 160, dur: 0.5, gain: 0.08, offset: 0.68, send: 0.7 });
  }

  _red() {
    // 반발 폭발: 서브 킥 + 크랙 + 잔향 테일 + 상승 파열
    this._tone({ type: 'sawtooth', f0: 240, f1: 36, dur: 0.4, gain: 0.26, send: 0.35,
      filter: { type: 'lowpass', f0: 2200, f1: 100, q: 3.2 } });
    this._sub(0, 0.95, 118, 26, 1.0);
    this._crack(0, 0.5, 3200, 1.2, 0.16, 0);
    this._noise({ dur: 0.95, gain: 0.42, type: 'lowpass', f0: 2600, f1: 110, q: 0.9, attack: 0.004, send: 0.5 });
    this._noise({ dur: 0.12, gain: 0.42, type: 'highpass', f0: 5200, f1: 1400, q: 0.7, attack: 0.002, send: 0.3 });
    this._tone({ type: 'square', f0: 460, f1: 64, dur: 0.3, gain: 0.13, send: 0.5 });
    this._debris(0.16, 0.22, 7, 0.7);
  }

  _purple() {
    // 0.95초 융합 차지 → 발사 → 관통 럼블
    this._tone({ type: 'sine', f0: 280, f1: 960, dur: 0.95, gain: 0.09, attack: 0.3, send: 0.5, pan: -0.3 });
    this._tone({ type: 'sine', f0: 420, f1: 1440, dur: 0.95, gain: 0.06, attack: 0.3, send: 0.5, pan: 0.3 });
    this._tone({ type: 'sawtooth', f0: 40, f1: 190, dur: 0.95, gain: 0.22, attack: 0.3, send: 0.3,
      filter: { type: 'lowpass', f0: 160, f1: 2600, q: 3.4 } });
    this._noise({ dur: 0.95, gain: 0.14, type: 'bandpass', f0: 600, f1: 4200, q: 2.0, attack: 0.6, send: 0.4 });
    // 발사
    this._sub(0.95, 1.0, 140, 22, 1.7);
    this._crack(0.95, 0.5, 2800, 1.0, 0.24, 0);
    this._noise({ dur: 1.6, gain: 0.34, type: 'lowpass', f0: 3200, f1: 70, q: 0.8, offset: 0.95, attack: 0.005, send: 0.55 });
    this._noise({ dur: 1.5, gain: 0.26, type: 'bandpass', f0: 1600, f1: 300, q: 0.9, offset: 0.95, attack: 0.03, send: 0.5 });
    this._tone({ type: 'sawtooth', f0: 74, f1: 48, dur: 1.6, gain: 0.16, offset: 0.95, send: 0.4,
      filter: { type: 'lowpass', f0: 520, f1: 180, q: 1.6 } });
    this._debris(1.1, 0.14, 6, 1.2);
  }

  _void(dur = 4.0) {
    // 무량공처: 깊은 저주파 공명 드론 + 맥동 + 우주적 반짝임 + 정보 과부하 고주파
    const handle = this._drone(dur, [
      { type: 'sawtooth', freq: 43, gain: 0.18, lf: 180, q: 2.6, lfo: 0.22, lfoDepth: 0.05 },
      { type: 'sawtooth', freq: 43.7, gain: 0.16, lf: 170, q: 2.6 },
      { type: 'sine', freq: 86, gain: 0.14, lf: 420, q: 1 },
      { type: 'triangle', freq: 129.5, gain: 0.06, lf: 800, q: 1 },
      { type: 'sine', freq: 261, gain: 0.035, lf: 1400, q: 1, filter: 'lowpass' }
    ], { attack: 0.9, release: 1.2, send: 0.55 });

    // 우주적 반짝임 (LFO 변조)
    this._tone({ type: 'sine', f0: 880, f1: 880, dur, gain: 0.022, attack: 1.0, send: 0.9 });
    this._tone({ type: 'sine', f0: 1320, f1: 1320, dur, gain: 0.014, attack: 1.2, send: 0.9 });
    // 정보의 폭주 (빠른 고음 블립)
    for (let i = 0; i < 16; i++) {
      const off = 0.6 + Math.random() * (dur - 1.6);
      this._tone({ type: 'triangle', f0: 1800 + Math.random() * 2400, f1: 900 + Math.random() * 1200, dur: 0.06, gain: 0.035, offset: off, send: 0.7, pan: (Math.random() * 2 - 1) * 0.8 });
    }
    this._noise({ dur: 2.4, gain: 0.1, type: 'bandpass', f0: 300, f1: 3200, q: 0.6, attack: 1.0, send: 0.85 });
    this._sub(0, 0.45, 55, 110, 1.5);
    return handle;
  }

  _shrine(dur = 4.0) {
    // 복마어주자: 핏빛 저주 드론 + 강림의 종소리 + 북(타이코) 타격 + 저음 포효
    const handle = this._drone(dur, [
      { type: 'sawtooth', freq: 32, gain: 0.24, lf: 140, q: 2.2 },
      { type: 'sawtooth', freq: 64.3, gain: 0.12, lf: 240, q: 2 },
      { type: 'square', freq: 96, gain: 0.05, lf: 460, q: 1.2, lfo: 0.5, lfoDepth: 0.02 },
      { type: 'sine', freq: 182, gain: 0.06, lf: 900, q: 1 }
    ], { attack: 0.5, release: 1.0, send: 0.5 });

    [130.8, 196, 261.6, 392, 523.2].forEach((f, i) => {
      this._tone({ type: 'sine', f0: f, f1: f * 0.985, dur: 3.4, gain: 0.1 / (i + 1), attack: 0.004, send: 0.9, offset: i * 0.04 });
    });
    // 신사 강림 — 깊은 북소리 2회
    this._sub(0.0, 0.85, 84, 24, 1.3);
    this._crack(0.0, 0.3, 700, 1.0, 0.2, 0);
    this._sub(0.62, 0.6, 70, 22, 1.5);
    // 주기적 북 + 참격
    for (let i = 1; i < Math.floor(dur / 1.1); i++) {
      this._sub(i * 1.1, 0.34, 72, 26, 0.7);
    }
    return handle;
  }

  _fuga() {
    // 활시위 당기기 (0.8초) → 발사음
    this._noise({ dur: 0.8, gain: 0.16, type: 'bandpass', f0: 200, f1: 1600, q: 3, attack: 0.6, send: 0.4 });
    this._tone({ type: 'sawtooth', f0: 62, f1: 210, dur: 0.8, gain: 0.12, attack: 0.4, send: 0.4,
      filter: { type: 'lowpass', f0: 260, f1: 1700, q: 2.2 } });
    this._tone({ type: 'sine', f0: 90, f1: 300, dur: 0.8, gain: 0.07, attack: 0.5, send: 0.5 });
    // 활시위 튕김 + 화살 발사
    this._tone({ type: 'triangle', f0: 620, f1: 96, dur: 0.28, gain: 0.22, offset: 0.8, send: 0.6 });
    this._noise({ dur: 0.4, gain: 0.28, type: 'highpass', f0: 2200, f1: 480, q: 0.6, offset: 0.8, send: 0.4 });
    this._crack(0.8, 0.3, 2400, 1.2, 0.14, 0);
    this._sub(0.8, 0.45, 140, 50, 0.5);
  }

  /** v4 — 개(開) 활시위 당김 소리 (짧은 수렴 차지) */
  fugaDraw() {
    if (!this.ctx || !this.enabled) return;
    this._noise({ dur: 0.2, gain: 0.14, type: 'bandpass', f0: 260, f1: 1900, q: 3.2, attack: 0.12, send: 0.35 });
    this._tone({ type: 'sawtooth', f0: 58, f1: 240, dur: 0.2, gain: 0.12, attack: 0.08, send: 0.4, filter: { type: 'lowpass', f0: 300, f1: 1900, q: 2.2 } });
    this._tone({ type: 'triangle', f0: 520, f1: 88, dur: 0.16, gain: 0.16, offset: 0.2, send: 0.6 });
    this._sub(0.2, 0.4, 150, 52, 0.4);
  }

  /** v4 — 개(開) 거대 불기둥 폭발음 (저역 서브 + 화염 포효 + 잔향) */
  fugaBlast() {
    if (!this.ctx || !this.enabled) return;
    this._sub(0, 1.1, 76, 20, 2.4);
    this._noise({ dur: 2.0, gain: 0.42, type: 'lowpass', f0: 1900, f1: 70, q: 0.7, attack: 0.006, send: 0.55 });
    this._noise({ dur: 1.4, gain: 0.24, type: 'bandpass', f0: 900, f1: 240, q: 0.8, offset: 0.05, attack: 0.02, send: 0.5 });
    this._tone({ type: 'sawtooth', f0: 94, f1: 30, dur: 1.8, gain: 0.18, send: 0.4, filter: { type: 'lowpass', f0: 480, f1: 120, q: 1.4 } });
    this._crack(0, 0.5, 1500, 1.2, 0.2, 0);
    this._debris(0.2, 0.2, 8, 1.6);
  }

  /** v4 — 공간참(空) 공간 균열 사운드 (가속 금속 스틸 + 저역 충격) */
  _space() {
    this._noise({ dur: 0.34, gain: 0.34, type: 'bandpass', f0: 5200, f1: 520, q: 4.2, attack: 0.002, send: 0.45 });
    this._tone({ type: 'triangle', f0: 2400, f1: 180, dur: 0.3, gain: 0.2, attack: 0.002, send: 0.6 });
    this._tone({ type: 'sawtooth', f0: 140, f1: 38, dur: 0.55, gain: 0.16, send: 0.35, filter: { type: 'lowpass', f0: 1600, f1: 120, q: 2.8 } });
    this._sub(0.02, 0.85, 96, 24, 0.9);
    this._crack(0.02, 0.5, 3000, 1.3, 0.16, 0);
  }

  _slashes(count = 3, spacing = 0.04, gain = 0.26, low = false, airy = false) {
    for (let i = 0; i < count; i++) {
      const off = i * spacing + (Math.random() * 0.012);
      const pitch = 0.85 + Math.random() * 0.4;
      const pan = (Math.random() * 2 - 1) * 0.6;
      // 칼날 마찰: 밴드패스 노이즈 스윕
      this._noise({ dur: 0.18, gain, type: 'bandpass', f0: 3800 * pitch, f1: 640 * pitch, q: 2.8, offset: off, send: 0.4, pan });
      // 얇은 금속 공명
      this._tone({ type: 'triangle', f0: 2000 * pitch, f1: 420 * pitch, dur: 0.12, gain: gain * 0.42, offset: off, send: 0.55, pan });
      this._tone({ type: 'sine', f0: 3100 * pitch, f1: 1500 * pitch, dur: 0.05, gain: gain * 0.22, offset: off, send: 0.6, pan: -pan });
      // 저역 타격
      if (low) this._sub(off, 0.32, 96, 46, 0.18);
      else this._tone({ type: 'sine', f0: 150, f1: 70, dur: 0.1, gain: gain * 0.45, offset: off, send: 0.25 });
      if (airy) this._noise({ dur: 0.22, gain: gain * 0.35, type: 'highpass', f0: 4600, q: 0.6, offset: off + 0.01, send: 0.45, pan: -pan });
    }
    if (low) this._sub(count * spacing + 0.02, 0.55, 100, 28, 0.6);
  }

  /** 영역전개 연속 참격 틱 (복마어주자) */
  slash(pitch = 1) {
    if (!this.ctx || !this.enabled) return;
    const p = pitch * (0.8 + Math.random() * 0.5);
    const pan = (Math.random() * 2 - 1) * 0.7;
    this._noise({ dur: 0.16, gain: 0.24, type: 'bandpass', f0: 4400 * p, f1: 620 * p, q: 2.8, send: 0.4, pan });
    this._tone({ type: 'triangle', f0: 2400 * p, f1: 460 * p, dur: 0.11, gain: 0.085, send: 0.55, pan: -pan });
    this._tone({ type: 'sine', f0: 1500 * p, f1: 900 * p, dur: 0.06, gain: 0.04, send: 0.5, pan });
    if (Math.random() < 0.5) this._noise({ dur: 0.1, gain: 0.1, type: 'highpass', f0: 5200, q: 0.6, send: 0.4, pan });
  }

  /** 파괴음 — 서브 킥 + 필터드 노이즈 폭발 + 크랙 + 파편 붕괴 (다층) */
  _boom(offset = 0, gain = 0.6, opts = {}) {
    const f0 = opts.f0 ?? 120;
    const f1 = opts.f1 ?? 30;
    const dur = opts.dur ?? 1.0;
    const nF0 = opts.noiseF0 ?? 1400;
    const nF1 = opts.noiseF1 ?? 90;
    this._sub(offset, gain * 0.95, f0, f1, dur * 0.85);
    // 메인 폭발 노이즈
    this._noise({ dur, gain, type: 'lowpass', f0: nF0, f1: nF1, q: 0.75, offset, attack: 0.004, send: 0.5 });
    // 중역 파열
    this._noise({ dur: dur * 0.5, gain: gain * 0.42, type: 'bandpass', f0: nF0 * 1.9, f1: nF0 * 0.45, q: 1.0, offset, attack: 0.003, send: 0.35 });
    // 트랜지언트 크랙
    this._crack(offset, gain * 0.55, nF0 * 1.7, 1.3, 0.12, 0);
    // 잔향 테일
    this._noise({ dur: dur * 1.5, gain: gain * 0.3, type: 'lowpass', f0: nF0 * 0.6, f1: 60, q: 0.6, offset: offset + dur * 0.25, attack: 0.02, send: 0.6 });
    // 파편 붕괴
    this._debris(offset + dur * 0.12, gain * 0.4, 6, dur * 0.8);
  }

  boom(strength = 1, opts = {}) {
    if (!this.ctx || !this.enabled) return;
    const g = clamp(strength, 0.15, 1.2);
    this._boom(0, 0.62 * g, {
      f0: opts.f0 ?? 110,
      f1: opts.f1 ?? 28,
      dur: (opts.dur ?? 1.1) * (0.7 + g * 0.5),
      noiseF0: opts.noiseF0 ?? 1600 * g,
      noiseF1: opts.noiseF1 ?? 80
    });
  }

  /** 건물 붕괴 굉음 — 저역 럼블 + 파편 다발 */
  collapse() {
    if (!this.ctx || !this.enabled) return;
    this._noise({ dur: 1.25, gain: 0.36, type: 'lowpass', f0: 560, f1: 64, q: 0.8, attack: 0.03, send: 0.55 });
    this._sub(0, 0.45, 66, 26, 1.0);
    for (let i = 0; i < 5; i++) {
      this._noise({ dur: 0.24, gain: 0.16, type: 'bandpass', f0: 980 - i * 150, f1: 280, q: 1.2, offset: 0.1 + i * 0.15, send: 0.45, pan: (Math.random() * 2 - 1) * 0.6 });
    }
    this._debris(0.1, 0.3, 8, 1.1);
  }

  /** 주령 소환 포탈 */
  portal() {
    if (!this.ctx || !this.enabled) return;
    this._tone({ type: 'sawtooth', f0: 200, f1: 38, dur: 0.95, gain: 0.2, attack: 0.05, send: 0.65,
      filter: { type: 'lowpass', f0: 1400, f1: 140, q: 3.2 } });
    this._noise({ dur: 0.85, gain: 0.22, type: 'bandpass', f0: 2000, f1: 160, q: 1.2, attack: 0.2, send: 0.6 });
    this._sub(0, 0.6, 74, 32, 0.9);
  }

  /** 주령 피격 / 분쇄 */
  hit(strength = 1) {
    if (!this.ctx || !this.enabled) return;
    const s = clamp(strength, 0.1, 1.2);
    this._noise({ dur: 0.24, gain: 0.34 * s, type: 'bandpass', f0: 950, f1: 180, q: 1.3, send: 0.4 });
    this._sub(0, 0.5 * s, 160, 44, 0.3);
    this._crack(0, 0.22 * s, 2200, 1.3, 0.08, (Math.random() * 2 - 1) * 0.4);
  }

  /** 주령 완전 소멸 — 대형 폭발 + 비명 + 붕괴 */
  bossDeath() {
    if (!this.ctx || !this.enabled) return;
    this._sub(0, 0.9, 130, 24, 1.3);
    this._crack(0, 0.5, 2600, 1.2, 0.2, 0);
    this._noise({ dur: 1.3, gain: 0.42, type: 'lowpass', f0: 2200, f1: 70, q: 0.8, attack: 0.004, send: 0.55 });
    // 괴물의 비명 (하강 톱니 + 포먼트)
    this._tone({ type: 'sawtooth', f0: 520, f1: 70, dur: 0.7, gain: 0.16, send: 0.6, pan: 0,
      filter: { type: 'bandpass', f0: 1100, f1: 320, q: 2.4 } });
    this._tone({ type: 'square', f0: 380, f1: 52, dur: 0.6, gain: 0.08, offset: 0.04, send: 0.6, pan: -0.3 });
    this._debris(0.15, 0.34, 12, 1.4);
  }

  /** 주령 투사체 발사 */
  bossShot() {
    if (!this.ctx || !this.enabled) return;
    this._tone({ type: 'sawtooth', f0: 280, f1: 80, dur: 0.32, gain: 0.12, send: 0.5,
      filter: { type: 'lowpass', f0: 1000, f1: 180, q: 2.2 } });
    this._noise({ dur: 0.28, gain: 0.16, type: 'bandpass', f0: 1300, f1: 280, q: 1.6, send: 0.45 });
    this._sub(0, 0.3, 110, 50, 0.3);
  }

  /** 무하한이 공격을 튕겨냄 */
  deflect() {
    if (!this.ctx || !this.enabled) return;
    this._tone({ type: 'sine', f0: 700, f1: 1400, dur: 0.22, gain: 0.16, send: 0.8, pan: -0.2 });
    this._tone({ type: 'sine', f0: 1050, f1: 2100, dur: 0.18, gain: 0.09, offset: 0.02, send: 0.8, pan: 0.2 });
    this._tone({ type: 'triangle', f0: 1600, f1: 900, dur: 0.16, gain: 0.06, offset: 0.03, send: 0.8 });
    this._noise({ dur: 0.16, gain: 0.08, type: 'highpass', f0: 3600, q: 0.8, send: 0.6 });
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
