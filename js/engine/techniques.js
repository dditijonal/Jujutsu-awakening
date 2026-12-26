/*
 * JUJUTSU: AWAKENING — 기술(수인) 시스템 · v4.0.0
 * ==============================================================================
 * 10개 기술(고죠 5 + 스쿠나 5)의 고유 3D 이펙트·파괴·카메라·사운드를 담당합니다.
 *   고죠: 무하한(Infinity) · 창(Blue) · 혁(Red) · 허식 자(Hollow Purple) · 무량공처(Unlimited Void)
 *   스쿠나: 해(Dismantle) · 팔(Cleave) · 공간참(Space Slash) · 개(Fuga) · 복마어주자(Malevolent Shrine)
 *
 * v4.0.0 핵심 변경
 *  · 정중앙 발사: 모든 공격 기술은 화면 정중앙 조준점(camera.getWorldDirection()) 방향으로만 발사합니다.
 *    손 스와이프 방향/각도(opts.angle)는 참격의 시각적 칼날 기울기(roll)에만 적용됩니다. (방향 왜곡 0)
 *  · 사거리 무제한: 모든 공격은 world.raycast + 보스 레이캐스트로 처음 닿는 지점에서 절단/폭발하고 종료.
 *    아무것도 못 맞고 1,000m 밖 우주로 이탈할 때만 조용히 회수합니다.
 *  · 실시간 rawDt: 쿨다운(CastGate·기술별 쿨다운)·예약 타이머·이펙트 수명·영역전개 12초 종료가
 *    모두 rawDt 기반 실시간 시계(this.clock, 초)로 흘러 슬로모션/히트스톱 중에도 절대 고착되지 않습니다.
 *  · 영역전개(무량공처·복마어주자) = DOMAIN_DURATION(12.0초) 자동 종료 + 領域 해제 버튼/수인 재시전 조기 해제.
 *  · 스쿠나 공간참(空) 정식 추가 · 개(開·푸가) 거대 불기둥 폭발 강화.
 */
import * as THREE from '../vendor/three.js';
import { getTechnique } from '../config/characters.js';
import { raySphere } from './raycast.js';

/* v3.0.0 — 기술 간 글로벌 딜레이 0.5초 (내부 타이머로만 처리 · UI 표시 절대 없음) */
export const GLOBAL_TECH_DELAY = 0.5; // seconds → 500ms

/** v4 — 영역전개(무량공처 · 복마어주자) 자동 종료 시간(초 · 실시간 rawDt 기준) */
export const DOMAIN_DURATION = 12.0;

/** v4 — 하늘로 쏠 때 1,000m 밖 우주 이탈로 보고 조용히 회수하는 한계 거리(m) */
export const MAX_RANGE = 1000;

/** v4 — 기술별 최소 재시전 간격(초 · 실시간 rawDt 기준). 전부 초 단위로 통일 */
export const TECH_COOLDOWN_SEC = {
  infinity: 0.4, blue: 0.4, red: 0.4, purple: 0.4, void: 0.4,
  dismantle: 0.2, cleave: 0.38, space: 0.5, fuga: 0.42, shrine: 0.4
};

/** 모든 기술 발동 사이에 정확히 0.5초 간격을 강제하는 내부 게이트 (순수 로직 — Node 검사 가능) */
export class CastGate {
  constructor(delaySec = GLOBAL_TECH_DELAY) {
    this.delayMs = delaySec * 1000;
    this.lastT = -Infinity;
  }
  /** nowMs 에 발동 허용되면 lastT 갱신 후 true, 0.5초가 안 지났으면 false */
  tryCast(nowMs) {
    if (!Number.isFinite(nowMs)) nowMs = 0;
    if (nowMs - this.lastT < this.delayMs - 1e-6) return false;
    this.lastT = nowMs;
    return true;
  }
  remaining(nowMs) {
    return Math.max(0, this.delayMs - (nowMs - this.lastT));
  }
  reset() { this.lastT = -Infinity; }
}

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _tmpV = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
const _tmpV3 = new THREE.Vector3();

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function rand(a, b) { return a + Math.random() * (b - a); }

/* ------------------------------------------------------------------ */
/*  셰이더                                                              */
/* ------------------------------------------------------------------ */
const ORB_VERT = /* glsl */`
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vV = normalize(-mv.xyz);
    vP = position;
    gl_Position = projectionMatrix * mv;
  }
`;
const ORB_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uTime;
  uniform float uOpacity;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.1);
    float swirl = 0.5 + 0.5 * sin(vP.x * 5.0 + uTime * 5.0 + sin(vP.y * 6.0 - uTime * 3.2) * 2.0);
    float swirl2 = 0.5 + 0.5 * sin(vP.z * 7.0 - uTime * 4.0 + vP.y * 3.0);
    float core = smoothstep(0.55, 0.0, length(vP));
    vec3 col = mix(uColorA, uColorB, clamp(fres * 0.55 + swirl * 0.32 + swirl2 * 0.13, 0.0, 1.0));
    col += uColorB * core * 0.65;
    float a = (0.30 + fres * 0.62 + swirl * 0.18 + core * 0.25) * uOpacity;
    gl_FragColor = vec4(col * (0.75 + fres * 1.9 + swirl * 0.3 + core * 0.8), a);
  }
`;

const SLASH_VERT = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const SLASH_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float x = vUv.x;
    float y = vUv.y;
    // 뾰족한 크레센트: 가운데가 두껍고 양 끝이 뾰족하게 사라짐
    float arc = 0.5 + 0.13 * sin(x * 3.14159) - 0.065;
    float d = abs(y - arc);
    float taper = pow(max(sin(clamp(x, 0.0, 1.0) * 3.14159), 0.0), 0.55);
    float halfW = 0.085 * taper + 0.002;
    float core = smoothstep(halfW, 0.0, d);
    float glow = smoothstep(halfW * 3.4, 0.0, d) * 0.4;
    float ends = smoothstep(0.0, 0.05, x) * smoothstep(1.0, 0.95, x);
    float a = (core * 1.15 + glow) * ends * uOpacity;
    vec3 col = mix(uColorA, uColorB, core);
    gl_FragColor = vec4(col * (1.0 + core * 2.4), a);
  }
`;

const BARRIER_VERT = /* glsl */`
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vW;
  void main() {
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vV = normalize(-mv.xyz);
    vW = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * mv;
  }
`;
const BARRIER_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uOpacity;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vW;
  void main() {
    float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.6);
    float gx = sin(vW.x * 5.5 + uTime * 1.6);
    float gy = sin(vW.y * 5.5 - uTime * 1.1);
    float gz = sin(vW.z * 5.5 + uTime * 1.3);
    float grid = smoothstep(0.86, 1.0, max(max(abs(gx * gy), abs(gy * gz)), abs(gz * gx)));
    float ripple = 0.5 + 0.5 * sin(vW.y * 2.2 - uTime * 3.0 + vW.x * 0.8);
    float a = (fres * 0.55 + grid * 0.34 + 0.025 + ripple * 0.03) * uOpacity;
    vec3 col = uColor * (0.9 + fres * 2.0 + grid * 1.1);
    gl_FragColor = vec4(col, a);
  }
`;

const VOID_VERT = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const VOID_FRAG = /* glsl */`
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uTime;
  uniform float uFade;
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash(i);
    float n100 = hash(i + vec3(1,0,0));
    float n010 = hash(i + vec3(0,1,0));
    float n110 = hash(i + vec3(1,1,0));
    float n001 = hash(i + vec3(0,0,1));
    float n101 = hash(i + vec3(1,0,1));
    float n011 = hash(i + vec3(0,1,1));
    float n111 = hash(i + vec3(1,1,1));
    return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
               mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
  }
  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.07 + vec3(11.3, 7.1, 4.7);
      a *= 0.5;
    }
    return v;
  }
  void main() {
    vec3 d = normalize(vDir);
    float n1 = fbm(d * 3.4 + vec3(uTime * 0.02, 0.0, -uTime * 0.015));
    float n2 = fbm(d * 6.5 - vec3(0.0, uTime * 0.02, uTime * 0.01));
    vec3 col = mix(vec3(0.015, 0.0, 0.07), uColorA, smoothstep(0.25, 0.85, n1));
    col += uColorB * pow(n2, 3.5) * 0.85;
    // 성운 코어 (위쪽 푸른-보라 띠)
    float neb = pow(max(0.0, sin(d.y * 3.0 + n1 * 4.0)), 6.0);
    col += mix(uColorA, vec3(0.35, 0.6, 1.0), n2) * neb * 0.35;
    // 별
    vec3 g = floor(d * 240.0);
    float h = hash(g);
    float tw = 0.55 + 0.45 * sin(uTime * 3.0 + h * 60.0);
    col += vec3(step(0.9962, h) * tw) * 1.3;
    // 정보의 흐름 (방사형 줄무늬)
    float lines = pow(abs(sin(d.y * 34.0 + n1 * 7.0 + uTime * 0.7)), 26.0);
    col += uColorB * lines * 0.38;
    float lines2 = pow(abs(sin(d.x * 26.0 - n2 * 6.0 - uTime * 0.5)), 30.0);
    col += uColorA * lines2 * 0.30;
    gl_FragColor = vec4(col, uFade);
  }
`;

/* ================================================================== */
/*  TechniqueSystem                                                     */
/* ================================================================== */
export class TechniqueSystem {
  constructor({ scene, camera, player, world, destruction, audio, rendererEngine, hooks }) {
    this.scene = scene;
    this.camera = camera;
    this.player = player;
    this.world = world;
    this.destruction = destruction;
    this.audio = audio;
    this.rendererEngine = rendererEngine;
    this.hooks = hooks || {};

    this.root = new THREE.Group();
    this.root.name = 'technique-fx';
    this.scene.add(this.root);

    this.characterId = 'gojo';
    this.effects = [];
    this.timers = [];
    this.infinity = null;
    this.domain = null;
    this._o = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this.castGate = new CastGate(GLOBAL_TECH_DELAY);
    this.fugaCharge = 0;
    this._chargeOrb = null;
    this._chargeRing = null;
    this._chargeT = 0;

    /* v4 — 실시간 rawDt 기반 시계(초) · 기술별 쿨다운 · 검증/디버그용 기록 */
    this.clock = 0;              // 초 단위 실시간(rawDt) 시계 — 모든 쿨다운·수명의 단일 기준
    this.techCastAt = {};        // techId → 마지막 발동 clock(초)
    this.lastCast = null;        // { techId, origin, dir, roll, angle, at }
    this.castLog = [];           // 최근 발동 기록 (최대 60개)
    this.log = [];               // 이벤트 기록 (cast / fugaExplode / domainStart / domainEnd …)
    this.lastExplosion = null;   // 마지막 폭발 지점 { x, y, z, radius, kind }
    this._pillarCount = 0;
    this._fugaExplodeCount = 0;       // 생성된 거대 불기둥 수 (개 · 푸가)
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();

    this.geos = {
      sphere: new THREE.SphereGeometry(1, 32, 24),
      sphereLow: new THREE.SphereGeometry(1, 20, 14),
      torus: new THREE.TorusGeometry(1, 0.035, 8, 48),
      torusThin: new THREE.TorusGeometry(1, 0.016, 6, 40),
      plane: new THREE.PlaneGeometry(1, 1),
      beam: (() => {
        const g = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
        g.rotateX(Math.PI / 2);
        g.translate(0, 0, 0.5);
        return g;
      })()
    };

    this._initLights();
  }

  _initLights() {
    const q = this.rendererEngine && this.rendererEngine.quality;
    const n = (q && q.fxLights) || 3;
    this.fxLights = [];
    for (let i = 0; i < n; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 46, 2);
      light.visible = false;
      this.root.add(light);
      this.fxLights.push({ light, life: 0, dur: 1, peak: 0 });
    }
    this._fxLightCursor = 0;
  }

  /** 주변 건물을 기술 색으로 물들이는 동적 PointLight */
  _flashLight(pos, color, peak = 60, dur = 0.55, distance = 46) {
    if (!this.fxLights || !this.fxLights.length) return;
    const slot = this.fxLights[this._fxLightCursor];
    this._fxLightCursor = (this._fxLightCursor + 1) % this.fxLights.length;
    slot.light.position.copy(pos);
    slot.light.color.set(color);
    slot.light.distance = distance;
    slot.light.intensity = peak;
    slot.light.visible = true;
    slot.life = dur;
    slot.dur = dur;
    slot.peak = peak;
  }

  _updateLights(dt) {
    if (!this.fxLights) return;
    for (const s of this.fxLights) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.light.intensity = 0;
        s.light.visible = false;
      } else {
        const k = s.life / s.dur;
        s.light.intensity = s.peak * k * k;
      }
    }
  }

  setCharacter(char) {
    this.characterId = char.id;
    this.reset();
  }

  get infinityActive() {
    return !!(this.infinity && this.infinity.timer > 0);
  }

  get domainActive() {
    return !!this.domain;
  }

  /** v4 — 영역전개 조기 해제 (領域 해제 버튼 · 수인 재시전 공용) */
  endDomain() {
    if (!this.domain || this.domain.ending) return false;
    this._endDomain('manual');
    return true;
  }

  /* ------------------------- 헬퍼 ------------------------- */
  _after(delay, fn) {
    this.timers.push({ t: delay, fn });
  }

  _log(type, data = {}) {
    this.log.push({ type, at: this.clock, ...data });
    if (this.log.length > 240) this.log.shift();
  }

  /**
   * v4 — 화면 정중앙 조준점: 카메라 정면(camera.getWorldDirection()) 방향.
   * 모든 공격 기술은 예외 없이 이 방향으로만 발사됩니다. (player.getAim 은 폴백)
   */
  _centerAim(outOrigin, outDir) {
    const aim = this.player && this.player.getAim ? this.player.getAim(this._tmpA, this._tmpB) : null;
    if (outOrigin) {
      if (aim && aim.origin) outOrigin.copy(aim.origin);
      else if (this.camera) outOrigin.copy(this.camera.position);
      else outOrigin.set(0, 0, 0);
    }
    let ok = false;
    if (this.camera && typeof this.camera.getWorldDirection === 'function') {
      const d = this.camera.getWorldDirection(this._tmpB);
      if (d && d.lengthSq() > 1e-10) {
        outDir.copy(d).normalize();
        ok = true;
      }
    }
    if (!ok) {
      if (aim && aim.dir) outDir.copy(aim.dir).normalize();
      else outDir.set(0, 0, -1);
    }
    return { origin: outOrigin, dir: outDir };
  }

  /** 발동 기록 (정중앙 발사 검증 · 디버그용) */
  _recordCast(techId, origin, dir, extra = {}) {
    const rec = {
      techId,
      at: this.clock,
      origin: origin ? { x: origin.x, y: origin.y, z: origin.z } : null,
      dir: dir ? { x: dir.x, y: dir.y, z: dir.z } : null,
      ...extra
    };
    this.lastCast = rec;
    this.castLog.push(rec);
    if (this.castLog.length > 60) this.castLog.shift();
    this._log('cast', { techId, ...extra });
    return rec;
  }

  _techCooldownOk(techId, nowSec) {
    const cd = TECH_COOLDOWN_SEC[techId] ?? 0;
    const last = this.techCastAt[techId];
    if (last !== undefined && (nowSec - last) < cd - 1e-6) return false;
    this.techCastAt[techId] = nowSec;
    return true;
  }

  _makeOrb(colorA, colorB, opacity = 1) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColorA: { value: new THREE.Color(colorA) },
        uColorB: { value: new THREE.Color(colorB) },
        uTime: { value: 0 },
        uOpacity: { value: opacity }
      },
      vertexShader: ORB_VERT,
      fragmentShader: ORB_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false
    });
    const mesh = new THREE.Mesh(this.geos.sphere, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    return mesh;
  }

  _makeTorus(color, opacity = 0.85, thin = false) {
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false
    });
    const mesh = new THREE.Mesh(thin ? this.geos.torusThin : this.geos.torus, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    return mesh;
  }

  _makeSlash(colorA, colorB, opacity = 1) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColorA: { value: new THREE.Color(colorA) },
        uColorB: { value: new THREE.Color(colorB) },
        uOpacity: { value: opacity }
      },
      vertexShader: SLASH_VERT,
      fragmentShader: SLASH_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false
    });
    const mesh = new THREE.Mesh(this.geos.plane, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;
    return mesh;
  }

  _makeBeam(color, opacity = 0.6) {
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false
    });
    const mesh = new THREE.Mesh(this.geos.beam, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    return mesh;
  }

  _nearbyBosses(pos, radius) {
    if (this.hooks.getBosses) return this.hooks.getBosses(pos, radius);
    return [];
  }

  /**
   * 사거리 판정: 월드(건물 셀·도로·프롭·정적 콜라이더) + 주령(보스) 중
   * 가장 먼저 부딪히는 지점. 없으면 null(하늘).
   */
  raycastAim(origin, dir, maxDist = MAX_RANGE) {
    let best = null;
    const w = this.world && this.world.raycast ? this.world.raycast(origin, dir, maxDist) : null;
    if (w) best = { dist: w.dist, point: w.point.clone(), type: w.type, cell: w.cell || null, boss: null };

    const bosses = this.hooks.getBosses ? this.hooks.getBosses(origin, maxDist + 5) : [];
    for (const b of bosses) {
      if (!b || !b.alive || b.dying) continue;
      const bx = b.group.position.x;
      const bz = b.group.position.z;
      const cy = b.group.position.y + (b.body ? b.body.position.y : 0) + (b.chestY || 2.6);
      const r1 = (b.radius || 2.4) * 1.18;
      let t = -1;
      const t1 = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, bx, cy, bz, r1);
      const t2 = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, bx, Math.max(0.6, cy * 0.42), bz, r1 * 0.92);
      if (t1 >= 0) t = t1;
      if (t2 >= 0 && (t < 0 || t2 < t)) t = t2;
      if (t >= 0 && t <= maxDist && (!best || t < best.dist)) {
        best = {
          dist: t,
          point: new THREE.Vector3().copy(origin).addScaledVector(dir, t),
          type: 'boss', cell: null, boss: b
        };
      }
    }
    return best;
  }

  /** 카메라 기준 우/상 벡터 (허공 긋기 각도 → 3D 참격 평면) */
  _screenBasis() {
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
    return { right, up };
  }

  /* ================================================================ */
  /*  발동 — 잠금·쿨타임·중복 차단 없음 (중첩 연사)                       */
  /* ================================================================ */
  cast(techId, opts = {}) {
    const tech = getTechnique(this.characterId, techId);
    if (!tech) return false;
    const fn = this['_cast_' + tech.effect];
    if (!fn) return false;
    // v4 — 모든 쿨다운은 초/ms 단위를 엄격히 분리해 실시간 rawDt 시계(this.clock, 초) 기준으로 판정.
    //   · opts.now(ms)가 주어지면 그 값을 ms → 초(now/1000)로 변환해 동일 기준으로 사용.
    const hasOptsNow = Number.isFinite(opts.now);
    const nowMs = hasOptsNow ? opts.now : this.clock * 1000;
    const nowSec = hasOptsNow ? nowMs / 1000 : this.clock;
    if (!this.castGate.tryCast(nowMs)) return false;
    if (!this._techCooldownOk(techId, nowSec)) return false;

    // v4 — 영역전개(무량공처·복마어주자) 수인 재시전 → 조기 해제
    if ((techId === 'void' && this.domain && this.domain.type === 'void' && !this.domain.ending)
      || (techId === 'shrine' && this.domain && this.domain.type === 'shrine' && !this.domain.ending)) {
      if (this.hooks.onTechnique) this.hooks.onTechnique(tech);
      this._recordCast(techId, null, null, { earlyEnd: true });
      this.endDomain();
      return true;
    }

    if (this.hooks.onTechnique) this.hooks.onTechnique(tech);
    fn.call(this, tech, opts || {});
    try { this._castFlair(tech, opts || {}); } catch (e) { /* 연출 실패는 무시 */ }
    return true;
  }

  /* ================================================================ */
  /*  v3.0.0 — 원작 고증 추가 연출 (characters.js 데이터 필드 주도)         */
  /*   castBanner/sixEyesFlash · vortex · whiteHotCore · dualityFusion ·  */
  /*   galaxyDome · slashPalette · webSlash · furnaceFlame · shrineRite    */
  /* ================================================================ */
  _castFlair(tech, opts) {
    if (tech.sixEyesFlash) this._sixEyesPulse(tech);
    if (tech.vortex) this._flairVortex(tech);
    if (tech.whiteHotCore) this._flairRedCore(tech);
    if (tech.dualityFusion) this._flairDuality(tech);
    if (tech.slashPalette) this._flairSlashPalette(tech, opts);
    if (tech.webSlash) this._flairWebSlash(tech);
    if (tech.furnaceFlame) this._flairFurnace(tech);
    if (tech.shrineRite) this._flairShrineRite(tech);
    if (tech.galaxyDome) this._flairGalaxy(tech);
  }

  /** 육안(六眼) — 시전 순간 눈앞의 푸른 빛번짐 + 주력 오라 파문 */
  _sixEyesPulse(tech) {
    this._centerAim(this._o, this._d);
    const ex = this._o.x + this._d.x * 0.55;
    const ey = this._o.y - 0.10 + this._d.y * 0.55;
    const ez = this._o.z + this._d.z * 0.55;
    this.destruction.spawnRing({ x: ex, y: ey, z: ez }, 0.12, 2.4, 0x9fe8ff, 0.32, 0.8);
    this.destruction.spawnFlash({ x: ex, y: ey, z: ez }, 0.08, 0.85, 0xdff6ff, 0.16, 0.85);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      this.destruction.spawnGlow(ex + Math.cos(a) * 0.35, ey + Math.sin(a) * 0.22, ez + Math.sin(a) * 0.35, {
        color: i % 2 ? 0x9fe8ff : 0xffffff, vx: Math.cos(a) * 1.8, vy: Math.sin(a) * 0.9, vz: Math.sin(a) * 1.8,
        life: 0.28, size0: 0.22, size1: 0.02, alpha: 0.9, drag: 2, gravity: 0
      });
    }
  }

  /** 창(蒼) — 파편·공기가 한 점으로 수렴하는 블랙홀식 와류 (안쪽으로 좁혀지는 링 + 흡인 입자) */
  _flairVortex(tech) {
    this._centerAim(this._o, this._d);
    const origin = this._o.clone(), dir = this._d.clone();
    const hit = this.raycastAim(origin, dir, MAX_RANGE);
    const center = hit ? hit.point.clone().addScaledVector(dir, 1.4) : origin.clone().addScaledVector(dir, 120);
    if (center.y < 1.9) center.y = 1.9;
    this.destruction.spawnRing(center, 3.4, 0.25, tech.color2, 0.62, 0.7);
    this.destruction.spawnRing(center, 2.4, 0.15, tech.color, 0.72, 0.6);
    const swirl = Math.random() * 6;
    for (let i = 0; i < 26; i++) {
      const a = swirl + i * 0.9;
      const rr = 4 + (i % 5) * 1.4;
      const sx = center.x + Math.cos(a) * rr;
      const sy = Math.max(0.4, center.y + Math.sin(a * 1.3) * rr * 0.6);
      const sz = center.z + Math.sin(a) * rr;
      const pull = 1.15;
      this.destruction.spawnGlow(sx, sy, sz, {
        color: i % 3 === 0 ? 0xffffff : (i % 3 === 1 ? tech.color : tech.color2),
        vx: (center.x - sx) * pull - Math.sin(a) * 2, vy: (center.y - sy) * pull, vz: (center.z - sz) * pull + Math.cos(a) * 2,
        life: 0.42, size0: 0.52, size1: 0.03, alpha: 0.95, drag: 0.5, gravity: 0
      });
    }
    this._flashLight(center, tech.color, 60, 0.6, 40);
  }

  /** 혁(赫) — 백열 붉은 코어 + 고속 충격파 링 */
  _flairRedCore(tech) {
    this._centerAim(this._o, this._d);
    const origin = this._o.clone(), dir = this._d.clone();
    const hit = this.raycastAim(origin, dir, MAX_RANGE);
    const center = hit ? hit.point.clone().addScaledVector(dir, 1.3) : origin.clone().addScaledVector(dir, 120);
    if (center.y < 1.6) center.y = 1.6;
    this.destruction.spawnFlash(center, 0.5, 4.2, 0xfff1e0, 0.18, 1.0);
    this.destruction.spawnRing(center, 0.8, 20, 0xffffff, 0.22, 0.85);
    this.destruction.spawnRing(center, 0.4, 15, tech.color, 0.34, 0.8);
    this.destruction.spawnRing(center, 0.2, 9, 0xffc2b8, 0.42, 0.7);
    this._flashLight(center, 0xffe2d6, 120, 0.3, 52);
  }

  /** 허식 자(茈) — 푸른 창(좌)과 붉은 혁(우)이 맞부딪혀 융합하는 찰나 + 보라 번개 잔상 */
  _flairDuality(tech) {
    this._centerAim(this._o, this._d);
    const origin = this._o.clone(), dir = this._d.clone();
    const { right, up } = this._screenBasis();
    const p = origin.clone().addScaledVector(dir, 1.7);
    const left = p.clone().addScaledVector(right, -1.15);
    const rightP = p.clone().addScaledVector(right, 1.15);
    this.destruction.spawnFlash(left, 0.2, 1.1, 0x2f8cff, 0.22, 0.9);
    this.destruction.spawnFlash(rightP, 0.2, 1.1, 0xff3b46, 0.22, 0.9);
    this.destruction.spawnFlash(p, 0.25, 1.8, 0xb34bff, 0.28, 0.95);
    for (let i = 0; i < 18; i++) {
      const k = i % 2;
      const from = k ? left : rightP;
      const col = k ? 0x5ab0ff : 0xff6a70;
      this.destruction.spawnGlow(from.x + rand(-0.2, 0.2), from.y + rand(-0.2, 0.2), from.z + rand(-0.2, 0.2), {
        color: col, vx: (p.x - from.x) * 4.2, vy: (p.y - from.y) * 4.2, vz: (p.z - from.z) * 4.2,
        life: 0.2, size0: 0.45, size1: 0.04, alpha: 0.95, drag: 0.2, gravity: 0
      });
    }
    // 보라빛 번개 잔상 (위아래로 튀는 플라즈마)
    for (let i = 0; i < 12; i++) {
      const off = new THREE.Vector3(rand(-1.2, 1.2), rand(-1.0, 1.0), rand(-1.2, 1.2));
      this.destruction.spawnGlow(p.x + off.x, p.y + off.y, p.z + off.z, {
        color: i % 2 ? 0xd9a8ff : 0x8a5cff, vx: off.x * 7, vy: off.y * 7 + 1, vz: off.z * 7,
        life: 0.26, size0: 0.35, size1: 0.02, alpha: 0.9, drag: 1.4, gravity: 0
      });
    }
  }

  /** 해(解) — 백·흑·적 삼색의 예리한 참격선 (긋는 각도 angle 그대로) */
  _flairSlashPalette(tech, opts) {
    this._centerAim(this._o, this._d);
    const origin = this._o.clone(), dir = this._d.clone();
    const roll = Number.isFinite(opts.angle) ? opts.angle : 0;
    const pal = tech.slashPalette || [0xffffff, 0x22222a, 0xff2f3a];
    const filters = [
      { a: pal[0], b: 0xffe4e0, len: 21, w: 1.9, life: 0.26, d: 0.0, r: roll },
      { a: pal[1], b: 0x3a3a44, len: 18, w: 1.5, life: 0.24, d: 0.55, r: roll + 0.025 },
      { a: pal[2], b: 0xff9a90, len: 16, w: 1.4, life: 0.22, d: 1.1, r: roll - 0.025 }
    ];
    for (const f of filters) {
      const start = origin.clone().addScaledVector(dir, 2.3 + f.d);
      this._spawnTravelSlash(start, dir.clone(), 96, f.r, f.a, f.b, f.len, f.w, f.life, f.d * 0.03);
    }
  }

  /** 팔(捌) — 거미줄/격자형 다중 참격 아크 */
  _flairWebSlash(tech) {
    this._centerAim(this._o, this._d);
    const origin = this._o.clone(), dir = this._d.clone();
    const hit = this.raycastAim(origin, dir, MAX_RANGE);
    const center = hit ? hit.point.clone() : origin.clone().addScaledVector(dir, 40);
    center.addScaledVector(dir, 0.6);
    if (center.y < 1.5) center.y = 1.5;
    for (let i = 0; i < 8; i++) {
      const horizontal = i % 2 === 0;
      const ang = horizontal ? 0 : Math.PI / 2;
      const off = ((i >> 1) - 1.5) * 1.5;
      const pos = new THREE.Vector3().copy(center);
      pos.y += horizontal ? off : 0;
      pos.x += horizontal ? 0 : off;
      const length = horizontal ? rand(9, 13) : rand(7, 10);
      this.spawnSlashFx(pos, i % 3 === 0 ? 0xffffff : 0xff4b5c, 0xffd9d4, length, rand(1.0, 1.8), ang + rand(-0.08, 0.08), 0.24, 0.03 * i);
    }
  }

  /** 개(開) — 두 손 사이에서 타오르는 검은 화로 불꽃 (차지 0.85초) */
  _flairFurnace(tech) {
    this._centerAim(this._o, this._d);
    const origin = this._o.clone(), dir = this._d.clone();
    const pos = origin.clone().addScaledVector(dir, 1.6);
    const dur = Math.max(0.4, (tech.params.castTime || 0.8) + 0.05);
    let t = 0;
    const fx = {
      update: (dt) => {
        t += dt;
        const k = Math.min(1, t / dur);
        // 검은 화로 불꽃: 어두운 연기 덩어리 + 안쪽 주황 잔불
        for (let i = 0; i < 2; i++) {
          this.destruction.spawnDust(pos.x + rand(-0.45, 0.45), pos.y + rand(-0.5, 0.3), pos.z + rand(-0.45, 0.45), {
            color: i === 0 ? 0x140c10 : 0x2a1410, life: rand(0.3, 0.55), size0: 0.5 + k * 0.4, size1: 1.1 + k * 0.5,
            alpha: 0.55, vx: rand(-0.6, 0.6), vy: rand(1.0, 2.4), vz: rand(-0.6, 0.6), drag: 1.2, gravity: -1.2
          });
          this.destruction.spawnGlow(pos.x + rand(-0.28, 0.28), pos.y + rand(-0.35, 0.35), pos.z + rand(-0.28, 0.28), {
            color: i === 0 ? 0xff7a1a : 0xffc46a, vx: rand(-0.8, 0.8), vy: rand(0.8, 2.2), vz: rand(-0.8, 0.8),
            life: 0.3, size0: 0.32 + k * 0.2, size1: 0.03, alpha: 0.9, drag: 1.6, gravity: -1
          });
        }
        return t < dur;
      },
      dispose: () => {}
    };
    this.effects.push(fx);
    this._flashLight(pos, 0xff5a1a, 36, dur, 20);
  }

  /** 복마어주자(伏魔御廚子) — 종·북 울림 파동 + 붉은 등롱 불빛 + 참격의 비 예고 */
  _flairShrineRite(tech) {
    const pp = this.player.getPosition();
    const sy = Math.sin(this.player.yaw), cy = Math.cos(this.player.yaw);
    const cx = clamp(pp.x - sy * 14, -90, 90);
    const cz = clamp(pp.z - cy * 14, -90, 90);
    this.destruction.spawnRing({ x: cx, y: 0.2, z: cz }, 3, 24, 0xc21a2c, 0.8, 0.8);
    this.destruction.spawnRing({ x: cx, y: 10, z: cz }, 1.5, 20, 0xff6a5a, 0.7, 0.55);
    this._flashLight(new THREE.Vector3(cx, 9, cz), 0xc21a2c, 110, 0.9, 95);
    for (let i = 0; i < 26; i++) {
      const a = rand(0, Math.PI * 2), rr = rand(2, 14);
      this.destruction.spawnGlow(cx + Math.cos(a) * rr, rand(1.5, 9), cz + Math.sin(a) * rr, {
        color: i % 3 === 0 ? 0xffd0a0 : 0xff5a3c, vx: rand(-0.8, 0.8), vy: rand(0.8, 3.2), vz: rand(-0.8, 0.8),
        life: rand(0.6, 1.4), size0: rand(0.3, 0.7), size1: 0.04, alpha: 0.9, drag: 0.8, gravity: -0.6
      });
    }
  }

  /** 무량공처(無量空處) — 검은 우주에 쏟아지는 백색 은하 빛줄기 (영역 개방 예열) */
  _flairGalaxy(tech) {
    const p = this.player.getPosition();
    for (let i = 0; i < 34; i++) {
      const a = (i / 34) * Math.PI * 2 * 3 + rand(-0.3, 0.3);
      const rr = 1 + (i / 34) * 14;
      this.destruction.spawnGlow(p.x + Math.cos(a) * rr, p.y + 1 + rand(0.2, 2.2), p.z + Math.sin(a) * rr, {
        color: i % 3 === 0 ? 0xffffff : (i % 3 === 1 ? 0xbfa4ff : 0x7a5cff),
        vx: -Math.cos(a) * 1.4, vy: rand(0.4, 1.6), vz: -Math.sin(a) * 1.4,
        life: rand(0.7, 1.5), size0: rand(0.25, 0.6), size1: 0.02, alpha: 0.9, drag: 0.5, gravity: 0
      });
    }
    this.destruction.spawnRing({ x: p.x, y: p.y + 1.4, z: p.z }, 0.5, 16, 0xd7b8ff, 1.0, 0.6);
  }

  /* ------------------------- 무하한 ------------------------- */
  _cast_infinity(tech) {
    const dur = tech.params.duration;
    this.player.playCastPose(tech.pose, tech.color, 0.9);
    this.audio.play(tech.sound);
    this.player.addShake(tech.camera.shake);
    this.player.kickFov(tech.camera.fov, 0.3);

    const pp = this.player.getPosition();
    this._flashLight(new THREE.Vector3(pp.x, pp.y + 1.2, pp.z), tech.color, 34, 0.55, 20);

    if (this.infinity) {
      this.infinity.timer = dur;
      const p = this.player.getPosition();
      this.destruction.spawnRing({ x: p.x, y: p.y + 0.08, z: p.z }, 0.6, 6.5, tech.color, 0.55, 0.8);
      return;
    }
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(tech.color) },
        uTime: { value: 0 },
        uOpacity: { value: 0 }
      },
      vertexShader: BARRIER_VERT,
      fragmentShader: BARRIER_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false
    });
    const mesh = new THREE.Mesh(this.geos.sphere, mat);
    mesh.scale.setScalar(tech.params.radius);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    this.root.add(mesh);

    // 내부 은은한 구체 + 외곽 헤일로 링
    const inner = this._makeOrb(tech.color, tech.color2, 0.22);
    mesh.add(inner);
    inner.scale.setScalar(0.82);
    const halo = this._makeTorus(tech.color2, 0.45, true);
    mesh.add(halo);
    halo.rotation.x = Math.PI / 2;
    halo.scale.setScalar(1.35);

    this.infinity = {
      timer: dur,
      max: dur,
      mesh, mat, inner, halo,
      pulseT: 0,
      tech
    };
    const p = this.player.getPosition();
    this.destruction.spawnRing({ x: p.x, y: p.y + 0.08, z: p.z }, 0.6, 5.5, tech.color, 0.6, 0.7);
    this.destruction.spawnRing({ x: p.x, y: p.y + 1.0, z: p.z }, 0.4, 3.6, tech.color2, 0.5, 0.55);
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      this.destruction.spawnGlow(p.x + Math.cos(a) * 1.2, p.y + rand(0.2, 2), p.z + Math.sin(a) * 1.2, {
        color: i % 2 ? tech.color : tech.color2, vx: Math.cos(a) * rand(2, 6), vy: rand(0.5, 2.5), vz: Math.sin(a) * rand(2, 6),
        life: rand(0.35, 0.8), size0: 0.45, size1: 0.04, alpha: 0.95, drag: 2, gravity: 0
      });
    }
  }

  _updateInfinity(dt) {
    const inf = this.infinity;
    if (!inf) return;
    inf.timer -= dt;
    const fadeIn = Math.min(1, (inf.max - inf.timer) / 0.25);
    const fadeOut = Math.min(1, inf.timer / 0.8);
    inf.mat.uniforms.uTime.value += dt;
    inf.mat.uniforms.uOpacity.value = fadeIn * fadeOut;
    inf.inner.material.uniforms.uTime.value += dt;
    inf.inner.material.uniforms.uOpacity.value = 0.22 * fadeIn * fadeOut;
    if (inf.halo) { inf.halo.rotation.z += dt * 0.9; inf.halo.material.opacity = 0.45 * fadeIn * fadeOut; }
    inf.mesh.position.set(this.player.pos.x, this.player.pos.y + 1.0, this.player.pos.z);
    const pulse = 1 + Math.sin(performance.now() * 0.004) * 0.02;
    inf.mesh.scale.setScalar(inf.tech.params.radius * pulse);

    inf.pulseT -= dt;
    if (inf.pulseT <= 0) {
      inf.pulseT = 1.15;
      this.destruction.spawnRing({ x: this.player.pos.x, y: this.player.pos.y + 0.08, z: this.player.pos.z }, inf.tech.params.radius * 0.5, inf.tech.params.radius * 2.6, inf.tech.color, 1.0, 0.4);
      for (const b of this._nearbyBosses(this.player.pos, 8)) {
        if (b.knockback) b.knockback(_tmpV.set(b.group.position.x - this.player.pos.x, 0, b.group.position.z - this.player.pos.z).normalize(), 3.5);
      }
    }
    if (inf.timer <= 0) {
      this.root.remove(inf.mesh);
      inf.mat.dispose();
      inf.inner.material.dispose();
      if (inf.halo) inf.halo.material.dispose();
      this.infinity = null;
    }
  }

  /* ------------------------- 창 (蒼) — 사거리 무제한 ------------------------- */
  _cast_blue(tech) {
    const aim = this._centerAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone();
    const hit = this.raycastAim(origin, dir, MAX_RANGE);
    const castT = tech.params.castTime;
    const P = tech.params, D = tech.destruction;
    this._recordCast(tech.id, origin, dir, { centerAim: true });

    // 충돌 지점이 곧 사거리. 하늘(무충돌)이면 1,000m 지점에서 정리
    const center = hit ? hit.point.clone().addScaledVector(dir, 1.4) : origin.clone().addScaledVector(dir, MAX_RANGE);
    if (center.y < 1.9) center.y = 1.9;
    const distToCenter = origin.distanceTo(center);

    this.player.playCastPose(tech.pose, tech.color, castT + 0.5);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, castT);

    // ---- 다층 코어: 흡인 오브 + 흰 코어 + 왜곡 헤일로 링 2겹 + 손→중심 빛줄기 ----
    const orb = this._makeOrb(tech.color, tech.color2, 1);
    orb.position.copy(center);
    this.root.add(orb);
    const core = this._makeOrb(0xffffff, tech.color2, 0.95);
    core.position.copy(center);
    this.root.add(core);
    const ring = this._makeTorus(tech.color2, 0.85, true);
    ring.position.copy(center);
    this.root.add(ring);
    const ring2 = this._makeTorus(tech.color, 0.72, true);
    ring2.position.copy(center);
    this.root.add(ring2);
    const ring3 = this._makeTorus(0xffffff, 0.55, true);
    ring3.position.copy(center);
    this.root.add(ring3);

    // 손에서 중심까지 뻗는 빛줄기 (먼 사거리에서도 흡인 위치가 보이도록)
    const tether = this._makeBeam(tech.color, 0.0);
    tether.position.copy(origin).addScaledVector(dir, 0.4);
    tether.quaternion.setFromUnitVectors(Z_AXIS, dir);
    tether.scale.set(0.14, 0.14, Math.max(0.1, distToCenter));
    this.root.add(tether);

    this._flashLight(center, tech.color, 70, castT + 0.5, Math.min(70, Math.max(26, distToCenter * 0.45)));

    let t = 0, fired = false, fade = 0, swirlA = Math.random() * 6;
    const self = this;
    const fx = {
      update: (dt) => {
        t += dt;
        const k = Math.min(1, t / castT);
        const r = 0.3 + Math.pow(k, 1.5) * P.orbRadius;
        orb.scale.setScalar(r);
        orb.material.uniforms.uTime.value = t * 5;
        core.scale.setScalar(r * 0.42);
        core.material.uniforms.uTime.value = t * 9;
        core.material.uniforms.uOpacity.value = (0.55 + 0.4 * Math.sin(t * 26)) * (1 - fade);
        ring.scale.setScalar(r * 1.45);
        ring.rotation.x += dt * 3.2; ring.rotation.y += dt * 2.4;
        ring2.scale.setScalar(r * 1.75);
        ring2.rotation.y -= dt * 2.8; ring2.rotation.z += dt * 1.6;
        ring3.scale.setScalar(r * 2.1);
        ring3.rotation.x -= dt * 2.0; ring3.rotation.y += dt * 3.4;
        tether.material.opacity = 0.34 * k * (0.7 + 0.3 * Math.sin(t * 30));
        tether.scale.x = tether.scale.y = 0.1 + 0.08 * k;

        if (!fired) {
          // 흡인 와류: 나선 꼬리 (두 갈래 소용돌이) + 빛 꼬리
          swirlA += dt * 7.5;
          for (let i = 0; i < 4; i++) {
            const a = swirlA + i * Math.PI * 0.5;
            const b = rand(-0.9, 0.9);
            const rr = rand(5, 12) * (1.15 - k * 0.5);
            const sx = center.x + Math.cos(a) * Math.cos(b) * rr;
            const sy = Math.max(0.4, center.y + Math.sin(b) * rr * 0.72 + Math.sin(a) * 0.6);
            const sz = center.z + Math.sin(a) * Math.cos(b) * rr;
            const pull = 3.6 / Math.max(0.3, t + 0.14);
            // 접선 성분(소용돌이) + 중심으로 끌어당김
            const tx = -Math.sin(a), tz = Math.cos(a);
            this.destruction.spawnDust(sx, sy, sz, {
              color: 0xbfe3ff, life: 0.42, size0: 0.9, size1: 0.22, alpha: 0.5,
              vx: (center.x - sx) * pull + tx * 5, vy: (center.y - sy) * pull, vz: (center.z - sz) * pull + tz * 5,
              drag: 0.15, gravity: 0
            });
            this.destruction.spawnGlow(sx, sy, sz, {
              color: i % 2 ? tech.color : tech.color2, life: 0.4, size0: 0.6, size1: 0.06, alpha: 0.95,
              vx: (center.x - sx) * (pull + 0.6) + tx * 7, vy: (center.y - sy) * (pull + 0.6), vz: (center.z - sz) * (pull + 0.6) + tz * 7,
              drag: 0.1, gravity: 0
            });
          }
          if (t >= castT) {
            fired = true;
            if (hit) {
              // 뭉개짐: 흡인 후 붕괴
              this.destruction.implodeSphere(center, D.radius, { force: D.force, debris: D.debris, dust: D.dust, kind: 'implode' });
              this.destruction.spawnFlash(center, 1.2, 7.5, tech.color2, 0.32, 0.95);
              this.destruction.spawnRing(center, 0.8, D.radius, tech.color, 0.75, 0.95);
              this.destruction.spawnRing(center, 0.4, D.radius * 0.72, tech.color2, 0.55, 0.8);
              this.destruction.spawnRing(center, 0.2, D.radius * 1.45, 0xffffff, 0.4, 0.6);
              this.destruction.spawnRing({ x: center.x, y: 0.1, z: center.z }, 1, D.radius * 1.2, tech.color, 0.9, 0.6);
              if (center.y < 9) this.destruction.crater({ x: center.x, y: 0, z: center.z }, 4.8);
            } else {
              // 하늘: 허공에서 잔광만 남기고 소멸
              this.destruction.spawnFlash(center, 0.6, 3, tech.color, 0.25, 0.7);
            }
            for (let i = 0; i < 34; i++) {
              this.destruction.spawnGlow(center.x, center.y, center.z, {
                color: i % 2 ? tech.color : tech.color2,
                vx: rand(-18, 18), vy: rand(-12, 18), vz: rand(-18, 18),
                life: rand(0.45, 1.15), size0: rand(0.6, 1.5), size1: 0.05, alpha: 0.95, drag: 2.0, gravity: 2
              });
            }
            this.player.addShake(tech.camera.shake);
            this.player.kickFov(tech.camera.fov, 0.05);
            self.audio.boom(0.75, { f0: 120, f1: 30, dur: 0.9, noiseF0: 1400, noiseF1: 90 });
          }
        } else {
          fade += dt;
          const f = Math.max(0, 1 - fade / 0.28);
          orb.scale.setScalar(Math.max(0.001, P.orbRadius * f * 1.2));
          orb.material.uniforms.uOpacity.value = f;
          core.material.uniforms.uOpacity.value = f * 0.8;
          core.scale.setScalar(Math.max(0.001, P.orbRadius * 0.5 * f));
          ring.scale.setScalar(P.orbRadius * 1.6 * (1 + fade * 3));
          ring.material.opacity = f * 0.7;
          ring2.scale.setScalar(P.orbRadius * 2.0 * (1 + fade * 4));
          ring2.material.opacity = f * 0.5;
          ring3.scale.setScalar(P.orbRadius * 2.5 * (1 + fade * 5));
          ring3.material.opacity = f * 0.35;
          tether.material.opacity = 0.34 * f;
          if (fade > 0.3) return false;
        }
        return true;
      },
      dispose: () => {
        this.root.remove(orb, core, ring, ring2, ring3, tether);
        orb.material.dispose(); core.material.dispose();
        ring.material.dispose(); ring2.material.dispose(); ring3.material.dispose();
        tether.material.dispose();
      }
    };
    this.effects.push(fx);
  }

  /* ------------------------- 혁 (赫) — 사거리 무제한 ------------------------- */
  _cast_red(tech) {
    const aim = this._centerAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone();
    const hit = this.raycastAim(origin, dir, MAX_RANGE);
    const D = tech.destruction;
    this._recordCast(tech.id, origin, dir, { centerAim: true });
    const center = hit ? hit.point.clone().addScaledVector(dir, 1.3) : origin.clone().addScaledVector(dir, MAX_RANGE);
    if (center.y < 1.6) center.y = 1.6;
    const distToCenter = origin.distanceTo(center);

    this.player.playCastPose(tech.pose, tech.color, 0.75);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, 0.3);
    this.player.addShake(tech.camera.shake);

    // ---- 다층 코어: 백열 코어 + 적색 오브 + 와이어 왜곡 셸 ----
    const core = this._makeOrb(tech.color, tech.color2, 1);
    core.position.copy(center);
    core.scale.setScalar(1.2);
    this.root.add(core);
    const whiteCore = this._makeOrb(0xffffff, tech.color2, 1);
    whiteCore.position.copy(center);
    whiteCore.scale.setScalar(0.55);
    this.root.add(whiteCore);
    const shell = new THREE.Mesh(this.geos.sphereLow, new THREE.MeshBasicMaterial({
      color: tech.color, transparent: true, opacity: 0.5, wireframe: true,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false
    }));
    shell.position.copy(center);
    shell.scale.setScalar(1.5);
    this.root.add(shell);

    // 충격파 굴절링: 빠른 외곽 + 느린 내곽 + 수직 링
    const shockRing = this._makeTorus(0xffffff, 0.85, true);
    shockRing.position.copy(center);
    shockRing.rotation.x = Math.PI / 2;
    this.root.add(shockRing);
    const shockRingV = this._makeTorus(tech.color2, 0.7, true);
    shockRingV.position.copy(center);
    this.root.add(shockRingV);

    // 손 → 폭발점까지 순간 섬광 빛줄기
    const streak = this._makeBeam(tech.color2, 0.85);
    streak.position.copy(origin).addScaledVector(dir, 0.4);
    streak.quaternion.setFromUnitVectors(Z_AXIS, dir);
    streak.scale.set(0.22, 0.22, Math.max(0.1, distToCenter));
    this.root.add(streak);

    this._flashLight(center, tech.color, 110, 0.6, Math.min(80, Math.max(30, distToCenter * 0.4)));

    if (hit) {
      this.destruction.blastSphere(center, D.radius, { force: D.force, debris: D.debris, dust: D.dust, dir, kind: 'blast' });
      this.destruction.spawnFlash(center, 1.2, 6.5, tech.color2, 0.28, 0.95);
      this.destruction.spawnRing(center, 1.0, D.radius, tech.color, 0.6, 0.95);
      this.destruction.spawnRing(center, 0.6, D.radius * 0.66, tech.color2, 0.42, 0.8);
      this.destruction.spawnRing({ x: center.x, y: 0.1, z: center.z }, 1.2, D.radius * 1.35, tech.color, 0.8, 0.65);
      if (center.y < 10) this.destruction.crater({ x: center.x, y: 0, z: center.z }, 5.4);
    } else {
      this.destruction.spawnFlash(center, 0.6, 3.2, tech.color, 0.25, 0.8);
    }
    // 불꽃 잔해
    for (let i = 0; i < 44; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = rand(0.1, 1.2);
      const sp = rand(8, 32);
      this.destruction.spawnGlow(center.x, center.y, center.z, {
        color: i % 3 === 0 ? tech.color2 : (i % 3 === 1 ? tech.color : 0xffb070),
        vx: Math.cos(a) * sp, vy: up * sp * 0.7, vz: Math.sin(a) * sp,
        life: rand(0.35, 0.95), size0: rand(0.6, 1.6), size1: 0.05, alpha: 1, drag: 2.4, gravity: 4
      });
    }
    for (let i = 0; i < 10; i++) {
      this.destruction.spawnDust(center.x + rand(-3, 3), center.y + rand(-1, 2), center.z + rand(-3, 3), {
        color: 0x6b5750, life: rand(0.7, 1.5), size0: 1.6, size1: rand(4, 7), alpha: 0.4, vy: rand(0.5, 2)
      });
    }

    let t = 0;
    const fx = {
      update: (dt) => {
        t += dt;
        const k = Math.min(1, t / 0.42);
        const ease = 1 - Math.pow(1 - k, 3);
        core.scale.setScalar(1.2 + ease * (D.radius * 0.55));
        core.material.uniforms.uTime.value = t * 9;
        core.material.uniforms.uOpacity.value = Math.pow(1 - k, 1.6);
        whiteCore.scale.setScalar(0.55 + ease * (D.radius * 0.32));
        whiteCore.material.uniforms.uOpacity.value = Math.pow(1 - k, 2.2);
        shell.scale.setScalar(1.5 + ease * D.radius);
        shell.material.opacity = 0.5 * Math.pow(1 - k, 2);
        shell.rotation.y += dt * 2.5;
        shell.rotation.x += dt * 1.2;
        shockRing.scale.setScalar(1.2 + ease * D.radius * 1.75);
        shockRing.material.opacity = 0.85 * Math.pow(1 - k, 1.8);
        shockRingV.scale.setScalar(1.0 + ease * D.radius * 1.25);
        shockRingV.material.opacity = 0.7 * Math.pow(1 - k, 1.6);
        shockRingV.rotation.y += dt * 2.0;
        streak.material.opacity = 0.85 * Math.pow(1 - Math.min(1, t / 0.16), 2);
        return t < 0.5;
      },
      dispose: () => {
        this.root.remove(core, whiteCore, shell, shockRing, shockRingV, streak);
        core.material.dispose(); whiteCore.material.dispose(); shell.material.dispose();
        shockRing.material.dispose(); shockRingV.material.dispose(); streak.material.dispose();
      }
    };
    this.effects.push(fx);
  }

  /* ------------------------- 허식 자 (茈) — 사거리 무제한 ------------------------- */
  _cast_purple(tech) {
    const aim = this._centerAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone();
    const P = tech.params, D = tech.destruction;
    const castT = P.castTime;
    this._recordCast(tech.id, origin, dir, { centerAim: true });

    this.player.playCastPose(tech.pose, tech.color, castT + 0.7);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, castT + 0.5);
    this.player.addShake(0.12);

    // ---- 차지: 창(파랑) + 혁(빨강) 융합 → 보라 플라즈마 코어 + 나선 에너지 ----
    const blueOrb = this._makeOrb(0x2f8cff, 0xcfe9ff, 1);
    const redOrb = this._makeOrb(0xff3b46, 0xffd2c2, 1);
    const purpleOrb = this._makeOrb(0xb34bff, 0xf6e0ff, 1);
    const whiteCore = this._makeOrb(0xffffff, 0xe6ccff, 0.9);
    const chargePos = new THREE.Vector3().copy(origin).addScaledVector(dir, 1.7);
    blueOrb.position.copy(chargePos);
    redOrb.position.copy(chargePos);
    purpleOrb.position.copy(chargePos);
    whiteCore.position.copy(chargePos);
    purpleOrb.scale.setScalar(0.01);
    whiteCore.scale.setScalar(0.01);
    this.root.add(blueOrb, redOrb, purpleOrb, whiteCore);

    // 나선 에너지 헤일로 (발사 후 궤적을 감음)
    const spiral1 = this._makeTorus(0xf0d4ff, 0.85, true);
    const spiral2 = this._makeTorus(0x9a5cff, 0.7, true);
    spiral1.visible = false; spiral2.visible = false;
    this.root.add(spiral1, spiral2);

    this._flashLight(chargePos, tech.color, 50, castT + 0.3, 22);

    let phase = 'charge';
    let t = 0;
    let travel = 0;
    let beam = null;
    let endFade = 0;
    let explodePos = null;
    let everHit = false;
    let lightT = 0;
    const fireOrigin = new THREE.Vector3();
    const self = this;

    const fx = {
      update: (dt) => {
        t += dt;
        if (phase === 'charge') {
          const k = Math.min(1, t / castT);
          const cx = origin.x, cy = origin.y, cz = origin.z;
          const r = 0.12 + k * 0.75;
          const orbit = (1 - k) * 0.55 + 0.08;
          // 두 색 구체가 반대 위상으로 나선 회전
          const c1 = Math.cos(t * 14), s1 = Math.sin(t * 14);
          blueOrb.position.set(cx + dir.x * 1.7 + c1 * orbit, cy + dir.y * 1.7 + s1 * orbit, cz + dir.z * 1.7);
          redOrb.position.set(cx + dir.x * 1.7 - c1 * orbit, cy + dir.y * 1.7 - s1 * orbit, cz + dir.z * 1.7);
          blueOrb.scale.setScalar(r * 0.62);
          redOrb.scale.setScalar(r * 0.62);
          blueOrb.material.uniforms.uTime.value = t * 8;
          redOrb.material.uniforms.uTime.value = t * 8;
          purpleOrb.position.copy(chargePos);
          purpleOrb.scale.setScalar(r * (0.4 + k * 0.9));
          purpleOrb.material.uniforms.uTime.value = t * 7;
          whiteCore.position.copy(chargePos);
          whiteCore.scale.setScalar(r * (0.12 + k * 0.32));
          whiteCore.material.uniforms.uTime.value = t * 11;
          blueOrb.material.uniforms.uOpacity.value = 1 - k * 0.55;
          redOrb.material.uniforms.uOpacity.value = 1 - k * 0.55;
          if (Math.random() < 0.9) {
            const a = Math.random() * Math.PI * 2;
            const rr = 1.5 - k * 0.95;
            self.destruction.spawnGlow(
              chargePos.x + Math.cos(a) * rr, chargePos.y + Math.sin(a * 1.7) * rr * 0.6, chargePos.z + Math.sin(a) * rr,
              { color: Math.random() < 0.5 ? 0x9ad0ff : 0xff8a8a, vx: (chargePos.x - (chargePos.x + Math.cos(a) * rr)) * 3.5, vy: rand(-0.5, 0.5), vz: (chargePos.z - (chargePos.z + Math.sin(a) * rr)) * 3.5, life: 0.32, size0: 0.5, size1: 0.05, alpha: 0.95, drag: 0.5, gravity: 0 }
            );
          }
          if (t >= castT) {
            // ---- 발사 ----
            phase = 'fly';
            blueOrb.visible = false; redOrb.visible = false;
            fireOrigin.set(origin.x, origin.y, origin.z).addScaledVector(dir, 2.2);
            purpleOrb.position.copy(fireOrigin);
            purpleOrb.scale.setScalar(P.orbRadius);
            purpleOrb.material.uniforms.uOpacity.value = 1;
            whiteCore.position.copy(fireOrigin);
            whiteCore.scale.setScalar(P.orbRadius * 0.42);
            whiteCore.material.uniforms.uOpacity.value = 0.9;

            const halo = self._makeTorus(0xd9a8ff, 0.85, true);
            halo.scale.setScalar(P.orbRadius * 1.5);
            purpleOrb.add(halo);
            const halo2 = self._makeTorus(0x8a5cff, 0.6, true);
            halo2.scale.setScalar(P.orbRadius * 1.9);
            halo2.rotation.x = 1.2;
            purpleOrb.add(halo2);
            purpleOrb.userData.r1 = halo; purpleOrb.userData.r2 = halo2;

            beam = self._makeBeam(0xa855f7, 0.45);
            beam.position.copy(fireOrigin);
            beam.quaternion.setFromUnitVectors(Z_AXIS, dir);
            beam.scale.set(2.4, 2.4, 0.01);
            self.root.add(beam);

            spiral1.position.copy(fireOrigin); spiral2.position.copy(fireOrigin);
            spiral1.visible = true; spiral2.visible = true;

            self.player.addShake(0.85);
            self.audio.boom(1.0, { f0: 130, f1: 24, dur: 1.1, noiseF0: 2600, noiseF1: 70 });
            self._flashLight(fireOrigin, 0xb34bff, 120, 0.7, 50);
          }
          return true;
        }

        if (phase === 'fly') {
          const prevPos = _tmpV.copy(purpleOrb.position);
          const step = P.speed * dt;
          const w = self.world && self.world.raycast ? self.world.raycast(prevPos, dir, step + 0.01) : null;
          let hitPoint = w ? w.point.clone() : null;
          let hitBoss = null;

          // 보스 충돌 (구체 2개로 몸통 근사)
          const nearBosses = self.hooks.getBosses ? self.hooks.getBosses(prevPos, step + 24) : [];
          for (const b of nearBosses) {
            if (!b || !b.alive || b.dying) continue;
            const bx = b.group.position.x, bz = b.group.position.z;
            const cy = b.group.position.y + (b.body ? b.body.position.y : 0) + (b.chestY || 2.6);
            const r1 = (b.radius || 2.4) * 1.2;
            let bt = -1;
            const t1 = raySphere(prevPos.x, prevPos.y, prevPos.z, dir.x, dir.y, dir.z, bx, cy, bz, r1);
            const t2 = raySphere(prevPos.x, prevPos.y, prevPos.z, dir.x, dir.y, dir.z, bx, Math.max(0.6, cy * 0.42), bz, r1 * 0.95);
            if (t1 >= 0) bt = t1;
            if (t2 >= 0 && (bt < 0 || t2 < bt)) bt = t2;
            if (bt >= 0 && bt <= step + 1.0) {
              const pt = prevPos.clone().addScaledVector(dir, Math.min(bt, step));
              if (!hitPoint || pt.distanceTo(prevPos) < hitPoint.distanceTo(prevPos)) { hitPoint = pt; hitBoss = b; }
            }
          }

          const endTravel = Math.min(step, hitPoint ? Math.max(0, prevPos.distanceTo(hitPoint)) : step);
          travel += endTravel;
          purpleOrb.position.copy(prevPos).addScaledVector(dir, endTravel);
          whiteCore.position.copy(purpleOrb.position);
          const pos = _tmpV2.copy(purpleOrb.position);

          // 경로 위 모든 것을 소멸
          if (endTravel > 0.001) {
            self.destruction.eraseAlongRay(prevPos, dir, endTravel + 0.6, D.radius, {
              force: D.force, debris: D.debris, dust: D.dust, sparkColor: 0xc98cff, kind: 'beam', dir
            });
          }

          // 빔 시각화 + 관통 잔상 (길이 = travel)
          beam.scale.set(2.4, 2.4, Math.max(0.01, travel));
          beam.material.opacity = 0.42;

          purpleOrb.rotation.y += dt * 4;
          purpleOrb.material.uniforms.uTime.value = t * 8;
          whiteCore.material.uniforms.uTime.value = t * 12;
          if (purpleOrb.userData.r1) { purpleOrb.userData.r1.rotation.z += dt * 5; purpleOrb.userData.r2.rotation.y += dt * 4; }
          purpleOrb.scale.setScalar(P.orbRadius * (0.95 + Math.sin(t * 30) * 0.06));
          whiteCore.scale.setScalar(P.orbRadius * 0.42 * (0.9 + Math.sin(t * 24) * 0.1));

          // 나선 에너지: 진행 축 주위를 감는 두 가닥
          const { right, up } = self._screenBasis();
          const spiralR = P.orbRadius * 1.75;
          for (let s = 0; s < 2; s++) {
            const ph = t * 16 + s * Math.PI;
            const ox = Math.cos(ph) * spiralR, oy = Math.sin(ph) * spiralR;
            const sx = pos.x + right.x * ox + up.x * oy;
            const sy = pos.y + right.y * ox + up.y * oy;
            const sz = pos.z + right.z * ox + up.z * oy;
            self.destruction.spawnGlow(sx, sy, sz, {
              color: s === 0 ? 0xe6c8ff : 0x8f4dff, vx: -dir.x * 2, vy: 0, vz: -dir.z * 2,
              life: rand(0.22, 0.4), size0: rand(0.6, 1.0), size1: 0.04, alpha: 0.95, drag: 0.6, gravity: 0
            });
          }
          spiral1.position.copy(pos); spiral2.position.copy(pos);
          spiral1.scale.setScalar(P.orbRadius * 1.7); spiral2.scale.setScalar(P.orbRadius * 2.1);
          spiral1.rotation.x += dt * 14; spiral1.rotation.y += dt * 9;
          spiral2.rotation.y -= dt * 12; spiral2.rotation.x += dt * 7;

          for (let i = 0; i < 3; i++) {
            self.destruction.spawnGlow(pos.x + rand(-1.5, 1.5), pos.y + rand(-1.5, 1.5), pos.z + rand(-1.5, 1.5), {
              color: i % 2 ? 0xd9a8ff : 0x8f4dff, vx: rand(-3, 3) - dir.x * 4, vy: rand(-1, 3), vz: rand(-3, 3) - dir.z * 4,
              life: rand(0.35, 0.8), size0: rand(0.7, 1.5), size1: 0.05, alpha: 0.9, drag: 1.4, gravity: 1
            });
          }
          if (Math.random() < 0.6) {
            self.destruction.spawnDust(pos.x, pos.y, pos.z, { color: 0xb596e6, life: rand(0.7, 1.3), size0: 1.6, size1: 5.5, alpha: 0.38, vy: 0.8, drag: 1.5 });
          }
          if (Math.random() < 0.35) self.player.addShake(0.12);

          // 동적 조명이 구체를 따라 이동
          lightT -= dt;
          if (lightT <= 0) { lightT = 0.09; self._flashLight(pos, 0xb34bff, 85, 0.22, 40); }

          // 충돌(건물/도로/프롭/보스) 또는 1,000m 우주 이탈 회수
          if (hitPoint || travel >= MAX_RANGE) {
            explodePos = hitPoint ? hitPoint.clone() : pos.clone();
            if (explodePos.y < 1.5) explodePos.y = 1.5;
            phase = 'end';
            endFade = 0;
            everHit = !!hitPoint;

            if (everHit) {
              self.destruction.blastSphere(explodePos, D.endRadius, { force: 22, debris: 1.1, dust: 1.6, kind: 'purple', dir });
              self.destruction.spawnFlash(explodePos, 2.5, 14, 0xf0d4ff, 0.45, 1.0);
              self.destruction.spawnFlash(explodePos, 1.2, 8, 0xb34bff, 0.3, 0.9);
              self.destruction.spawnFlash(explodePos, 0.7, 4.5, 0xffffff, 0.2, 1.0);
              self.destruction.spawnRing(explodePos, 2, D.endRadius, 0xb34bff, 0.85, 0.95);
              self.destruction.spawnRing(explodePos, 1, D.endRadius * 0.7, 0xf0d4ff, 0.6, 0.8);
              self.destruction.spawnRing(explodePos, 0.5, D.endRadius * 1.7, 0xffffff, 0.5, 0.6);
              self.destruction.spawnRing({ x: explodePos.x, y: 0.1, z: explodePos.z }, 2, D.endRadius * 1.4, 0x9a5cff, 1.0, 0.65);
              if (explodePos.y < 14) self.destruction.crater({ x: explodePos.x, y: 0, z: explodePos.z }, 7.5);
              for (let i = 0; i < 52; i++) {
                const a = Math.random() * Math.PI * 2, b = rand(-1, 1);
                const sp = rand(10, 36);
                self.destruction.spawnGlow(explodePos.x, explodePos.y, explodePos.z, {
                  color: i % 3 === 0 ? 0xffffff : (i % 3 === 1 ? 0xd9a8ff : 0xb34bff),
                  vx: Math.cos(a) * sp, vy: b * sp * 0.8 + 6, vz: Math.sin(a) * sp,
                  life: rand(0.5, 1.3), size0: rand(0.7, 1.8), size1: 0.05, alpha: 1, drag: 2.0, gravity: 2
                });
              }
              for (let i = 0; i < 14; i++) {
                self.destruction.spawnDust(explodePos.x + rand(-5, 5), explodePos.y + rand(-1, 3), explodePos.z + rand(-5, 5), {
                  color: 0x6a4d86, life: rand(1.2, 2.4), size0: 2.4, size1: rand(7, 12), alpha: 0.5, vy: rand(1, 3)
                });
              }
              self._flashLight(explodePos, 0xc77dff, 150, 0.8, 70);
              self.player.addShake(1.2);
              self.audio.boom(1.1, { f0: 120, f1: 22, dur: 1.6, noiseF0: 2600, noiseF1: 60 });
            }
          }
          return true;
        }

        // ---- end: 폭발 후 정리 ----
        endFade += dt;
        const k = Math.min(1, endFade / 0.55);
        purpleOrb.position.copy(explodePos);
        purpleOrb.scale.setScalar(Math.max(0.01, P.orbRadius * (1 + k * 2.2) * (1 - k)));
        purpleOrb.material.uniforms.uOpacity.value = 1 - k;
        whiteCore.position.copy(explodePos);
        whiteCore.scale.setScalar(Math.max(0.01, P.orbRadius * 0.5 * (1 - k)));
        whiteCore.material.uniforms.uOpacity.value = 1 - k;
        purpleOrb.material.uniforms.uTime.value += dt * 4;
        beam.material.opacity = 0.42 * Math.pow(1 - k, 2);
        spiral1.material.opacity = 0.8 * (1 - k); spiral2.material.opacity = 0.65 * (1 - k);
        spiral1.visible = spiral2.visible = k < 1;
        return endFade < 0.6;
      },
      dispose: () => {
        self.root.remove(blueOrb, redOrb, purpleOrb, whiteCore, spiral1, spiral2);
        blueOrb.material.dispose(); redOrb.material.dispose(); purpleOrb.material.dispose(); whiteCore.material.dispose();
        spiral1.material.dispose(); spiral2.material.dispose();
        if (purpleOrb.userData.r1) purpleOrb.userData.r1.material.dispose();
        if (purpleOrb.userData.r2) purpleOrb.userData.r2.material.dispose();
        if (beam) { self.root.remove(beam); beam.material.dispose(); }
      }
    };
    this.effects.push(fx);
  }

  /* ------------------------- 무량공처 ------------------------- */
  _cast_void(tech) {
    const P = tech.params;
    this.player.playCastPose(tech.pose, tech.color, 1.5);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, P.castTime + 0.6);
    this.player.addShake(tech.camera.shake);
    this.hooks.onDomain && this.hooks.onDomain('casting', 'void');
    this._log('domainCast', { domainType: 'void' });
    this._after(P.castTime, () => {
      this._startVoidDomain(tech);
    });
  }

  _startVoidDomain(tech) {
    const P = tech.params;
    // 재발동(중첩) 시 기존 영역은 깨끗이 정리하고 새로 개방
    if (this.domain) this._disposeDomain();

    const p = this.player.getPosition();
    const center = new THREE.Vector3(p.x, 1.2, p.z);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColorA: { value: new THREE.Color(0x5b2fd6) },
        uColorB: { value: new THREE.Color(0xd7b8ff) },
        uTime: { value: 0 },
        uFade: { value: 0 }
      },
      vertexShader: VOID_VERT,
      fragmentShader: VOID_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      toneMapped: false,
      fog: false
    });
    const dome = new THREE.Mesh(this.geos.sphere, mat);
    dome.position.copy(center);
    dome.scale.setScalar(0.05);
    dome.frustumCulled = false;
    dome.renderOrder = -5;
    this.root.add(dome);

    const innerGlow = this._makeOrb(0x7a5cff, 0xffffff, 0.0);
    innerGlow.position.copy(center);
    innerGlow.scale.setScalar(P.radius * 0.99);
    innerGlow.material.side = THREE.BackSide;
    this.root.add(innerGlow);

    // 정보선 링 (회전하는 얇은 원환 3겹 — 무한 정보의 흐름)
    const infoRings = [];
    for (let i = 0; i < 3; i++) {
      const ring = this._makeTorus(i === 1 ? 0xffffff : 0xb79bff, 0.0, true);
      ring.position.copy(center);
      ring.scale.setScalar(P.radius * (0.35 + i * 0.22));
      ring.rotation.set(Math.PI / 2 + (i - 1) * 0.5, i * 0.9, i * 0.4);
      this.root.add(ring);
      infoRings.push(ring);
    }

    this.domain = {
      type: 'void',
      techId: tech.id,
      tech,
      center,
      radius: P.radius,
      timer: DOMAIN_DURATION,
      max: DOMAIN_DURATION,
      startedAt: this.clock,
      expiresAt: this.clock + DOMAIN_DURATION,
      dome, mat, innerGlow, infoRings, handle: null,
      startT: 0,
      startingT: 0,
      pulseT: 0,
      stunT: 0,
      audioHandle: null,
      ending: false,
      fade: 0
    };
    this._log('domainStart', { domainType: 'void', duration: DOMAIN_DURATION });

    if (this.rendererEngine) this.rendererEngine.setMood('void');
    this.hooks.onDomain && this.hooks.onDomain('void');
    this.player.addShake(0.5);
    this.player.playCastPose('pray', 0x7a5cff, 1.2);

    // 주령 정보 과부하 → 영역전개 직격(소멸 판정)
    this.destruction.onHitBosses && this.destruction.onHitBosses(center, P.radius, { kind: 'void', force: 0 });
    this.destruction.spawnRing({ x: center.x, y: 0.15, z: center.z }, 2, P.radius, 0x8a6bff, 1.2, 0.85);
    this.destruction.spawnRing({ x: center.x, y: 6, z: center.z }, 2, P.radius * 0.8, 0xd7b8ff, 1.0, 0.6);
    this.destruction.spawnRing({ x: center.x, y: 12, z: center.z }, 1, P.radius * 1.15, 0xffffff, 0.8, 0.45);
    this.destruction.spawnFlash(center, 2, 16, 0xb79bff, 0.6, 0.7);
    this._flashLight(new THREE.Vector3(center.x, 6, center.z), 0x8a6bff, 130, 1.4, 110);
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * Math.PI * 2;
      this.destruction.spawnGlow(center.x + Math.cos(a) * rand(2, 16), rand(0.5, 10), center.z + Math.sin(a) * rand(2, 16), {
        color: i % 3 === 0 ? 0xffffff : (i % 3 === 1 ? 0xbfa4ff : 0x7a5cff),
        vx: rand(-1, 1), vy: rand(1, 5), vz: rand(-1, 1), life: rand(1.0, 2.4), size0: rand(0.5, 1.3), size1: 0.05, alpha: 0.9, drag: 0.6, gravity: 0.3
      });
    }
  }

  _cast_shrine(tech) {
    const P = tech.params;
    this.player.playCastPose(tech.pose, tech.color, 1.7);
    this.player.kickFov(tech.camera.fov, P.castTime + 0.6);
    this.player.addShake(tech.camera.shake);
    this._log('domainCast', { domainType: 'shrine' });

    this._after(P.castTime, () => {
      this._startShrineDomain(tech);
    });
  }

  _startShrineDomain(tech) {
    const P = tech.params;
    if (this.domain) this._disposeDomain(); // 재발동 = 새로 개방 (잠금 없음)

    const pp = this.player.getPosition();
    const sy = Math.sin(this.player.yaw), cy = Math.cos(this.player.yaw);
    const fwdX = -sy, fwdZ = -cy;
    const scx = clamp(pp.x + fwdX * 14, -90, 90);
    const scz = clamp(pp.z + fwdZ * 14, -90, 90);
    const center = new THREE.Vector3(scx, 0, scz);

    const shrine = this._buildShrine();
    shrine.position.set(scx, -18, scz);
    shrine.rotation.y = this.player.yaw + Math.PI;
    this.root.add(shrine);

    this._after(0.65, () => {
      this.destruction.blastSphere({ x: scx, y: 3, z: scz }, 12, { force: 26, debris: 1.5, dust: 1.8, kind: 'shrine' });
      this.destruction.spawnRing({ x: scx, y: 0.15, z: scz }, 2, 18, 0xff4436, 0.9, 0.9);
      this.player.addShake(0.85);
      if (this.audio) this.audio.collapse();
    });

    this.domain = {
      type: 'shrine',
      techId: tech.id,
      tech,
      center,
      radius: P.radius,
      timer: DOMAIN_DURATION,
      max: DOMAIN_DURATION,
      startedAt: this.clock,
      expiresAt: this.clock + DOMAIN_DURATION,
      shrine,
      slashT: 0.5,
      stunT: 0,
      emberT: 0,
      mistT: 0,
      riseT: 0,
      ending: false,
      fade: 0,
      audioHandle: null
    };
    this._log('domainStart', { domainType: 'shrine', duration: DOMAIN_DURATION });

    if (this.rendererEngine) this.rendererEngine.setMood('shrine');
    this.hooks.onDomain && this.hooks.onDomain('shrine');
    this.domain.audioHandle = this.audio.play(tech.sound);
    this.player.addShake(0.6);
    this.player.playCastPose('pray', 0xff3b4e, 1.2);
    this.destruction.onHitBosses && this.destruction.onHitBosses(this.domain.center, P.radius, { kind: 'shrine', force: 14 });
    this.destruction.spawnRing({ x: scx, y: 0.15, z: scz }, 2, P.radius, 0xff3b30, 1.2, 0.85);
    this.destruction.spawnRing({ x: scx, y: 4, z: scz }, 1, P.radius * 0.75, 0xff8a6a, 0.9, 0.5);
    this._flashLight(new THREE.Vector3(scx, 8, scz), 0xff3b30, 140, 1.6, 120);
  }

  _buildShrine() {
    const g = new THREE.Group();
    const crimson = new THREE.MeshStandardMaterial({ color: 0x8c1220, roughness: 0.5, metalness: 0.18, emissive: 0x1a0204, emissiveIntensity: 0.8 });
    const darkWood = new THREE.MeshStandardMaterial({ color: 0x1b080a, roughness: 0.68, metalness: 0.12 });
    const bone = new THREE.MeshStandardMaterial({ color: 0xe6ddcf, roughness: 0.78, metalness: 0.02 });
    const ember = new THREE.MeshStandardMaterial({ color: 0xff5a3c, emissive: 0xff2a14, emissiveIntensity: 2.4, roughness: 0.5 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xc9a45c, roughness: 0.38, metalness: 0.75, emissive: 0x2a1604, emissiveIntensity: 0.6 });
    const roofTile = new THREE.MeshStandardMaterial({ color: 0x231014, roughness: 0.55, metalness: 0.25 });
    const glowLine = new THREE.MeshBasicMaterial({ color: 0xff5533, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const lantern = new THREE.MeshStandardMaterial({ color: 0xffd0a0, emissive: 0xff7a2a, emissiveIntensity: 2.2, roughness: 0.5 });

    const addBox = (w, h, d, x, y, z, mat, ry = 0, rx = 0, rz = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      g.add(m);
      return m;
    };
    const addCyl = (rt, rb, h, x, y, z, mat, seg = 12) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      g.add(m);
      return m;
    };

    // 기단(플랫폼) + 계단
    addBox(20, 1.2, 20, 0, 0.6, 0, darkWood);
    addBox(21.5, 0.35, 21.5, 0, 1.35, 0, crimson);
    // 기단 테두리 금장 띠
    addBox(21.8, 0.12, 21.8, 0, 1.54, 0, gold);
    for (let i = 0; i < 3; i++) addBox(7, 0.3, 0.9, 0, 0.15 + (2 - i) * 0.0, 11 + i * 0.85, darkWood);
    addBox(7, 0.3, 0.9, 0, 0.15, 11.4, darkWood);
    addBox(7, 0.6, 0.9, 0, 0.3, 12.25, darkWood);
    addBox(7, 0.9, 0.9, 0, 0.45, 13.1, darkWood);

    // 기둥 4개 (본전)
    for (const [px, pz] of [[-6, -5], [6, -5], [-6, 5], [6, 5]]) {
      addCyl(0.55, 0.68, 9.5, px, 1.5 + 4.75, pz, crimson, 14);
      addBox(1.7, 0.5, 1.7, px, 1.75, pz, darkWood);
      addBox(1.4, 0.22, 1.4, px, 10.9, pz, gold);
      addCyl(0.6, 0.6, 0.22, px, 6.2, pz, ember, 14);
      addCyl(0.6, 0.6, 0.18, px, 4.1, pz, ember, 14);
    }
    for (const [px, pz] of [[-8.6, -2], [8.6, -2], [-8.6, 6], [8.6, 6]]) {
      addCyl(0.32, 0.4, 6.4, px, 1.5 + 3.2, pz, crimson, 10);
      addBox(0.9, 0.16, 0.9, px, 7.95, pz, gold);
    }

    // 지붕 (겹처마 + 처마 끝 들림 + 기와 능선)
    addBox(22, 0.55, 22, 0, 11.2, 0, darkWood);
    addBox(20.5, 0.5, 20.5, 0, 12.0, 0, crimson);
    addBox(16, 0.55, 16, 0, 13.1, 0, crimson);
    addBox(11, 1.1, 11, 0, 14.0, 0, darkWood);
    addBox(7, 0.7, 7, 0, 14.85, 0, roofTile);
    // 지붕 능선 4개 (기와 장식)
    for (const s of [-1, 1]) {
      addBox(0.28, 0.3, 15.5, s * 4.2, 14.55, 0, gold);
      addBox(15.5, 0.3, 0.28, 0, 14.55, s * 4.2, gold);
    }
    // 처마 끝 들림 (모서리 4곳)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addBox(3.6, 0.35, 1.2, sx * 10.6, 11.55, sz * 10.6, darkWood, sx * sz * -0.7, 0, sx * 0.35);
        addBox(1.2, 0.35, 3.6, sx * 10.6, 11.55, sz * 10.6, darkWood, sx * sz * -0.7, 0, sx * 0.35);
        // 처마 끝 금장
        addBox(0.5, 0.45, 0.5, sx * 12.0, 12.05, sz * 12.0, gold);
      }
    }
    // 꼭대기 장식 + 뿔
    addBox(0.5, 2.2, 0.5, 0, 16.4, 0, ember);
    addCyl(0.1, 0.5, 2.6, -2.4, 16.0, 0, bone, 8).rotation.z = 0.5;
    addCyl(0.1, 0.5, 2.6, 2.4, 16.0, 0, bone, 8).rotation.z = -0.5;

    // 토리이 문 (정면) + 신목 장식
    addCyl(0.42, 0.5, 10, -5.5, 1.5 + 5, 10.5, crimson, 12);
    addCyl(0.42, 0.5, 10, 5.5, 1.5 + 5, 10.5, crimson, 12);
    addBox(14.5, 0.6, 0.8, 0, 11.9, 10.5, darkWood);
    addBox(12, 0.45, 0.5, 0, 10.4, 10.5, crimson);
    addBox(16.5, 0.5, 1.4, 0, 12.5, 10.5, crimson);
    addBox(2.4, 0.45, 1.2, -8.4, 12.85, 10.5, crimson, 0, 0, 0.22);
    addBox(2.4, 0.45, 1.2, 8.4, 12.85, 10.5, crimson, 0, 0, -0.22);

    // 해골 장식 (입구 양옆 + 지붕 위)
    const skull = (x, y, z, s = 1) => {
      const sk = new THREE.Mesh(new THREE.SphereGeometry(0.85 * s, 12, 10), bone);
      sk.position.set(x, y, z);
      sk.scale.set(1, 1.12, 0.95);
      g.add(sk);
      const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.9 * s, 0.5 * s, 0.8 * s), bone);
      jaw.position.set(x, y - 0.55 * s, z + 0.1 * s);
      g.add(jaw);
      const h1 = new THREE.Mesh(new THREE.ConeGeometry(0.16 * s, 1.3 * s, 7), bone);
      h1.position.set(x - 0.6 * s, y + 0.75 * s, z);
      h1.rotation.z = 0.6;
      g.add(h1);
      const h2 = h1.clone();
      h2.position.x = x + 0.6 * s;
      h2.rotation.z = -0.6;
      g.add(h2);
      for (const ex of [-0.28 * s, 0.28 * s]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.13 * s, 8, 6), ember);
        eye.position.set(x + ex, y + 0.1 * s, z + 0.68 * s);
        g.add(eye);
      }
    };
    skull(-8.4, 2.7, 10.2, 1.15);
    skull(8.4, 2.7, 10.2, 1.15);
    skull(0, 16.2, 4.6, 0.8);
    skull(-7.8, 12.6, 7.8, 0.6);
    skull(7.8, 12.6, 7.8, 0.6);

    // 붉은 등롱 (입구 좌우 + 처마 아래)
    for (const [lx, ly, lz] of [[-4.2, 9.0, 8.6], [4.2, 9.0, 8.6], [-8.6, 5.6, 6], [8.6, 5.6, 6]]) {
      const lm = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), lantern);
      lm.position.set(lx, ly, lz);
      lm.scale.set(1, 1.25, 1);
      g.add(lm);
      addCyl(0.05, 0.05, 1.2, lx, ly + 0.9, lz, darkWood, 6);
    }

    // 지붕 밑 흰 천(시메나와 느낌) — 장식 띠
    addBox(10.5, 0.3, 0.3, 0, 10.5, 8.9, bone);

    // 내부 붉은 빛 / 안쪽 벽면
    addBox(10.5, 7.5, 0.3, 0, 5.2, -6.5, darkWood);
    const innerGlow = addBox(8.5, 5.5, 0.15, 0, 5.0, -6.25, glowLine);
    innerGlow.material = glowLine;
    // 바닥의 불타는 균열
    addBox(12, 0.08, 12, 0, 1.56, 0, glowLine).rotation.y = 0.785;
    addBox(15, 0.06, 0.6, 0, 1.57, 0, glowLine);
    addBox(0.6, 0.06, 15, 0, 1.57, 0, glowLine);

    return g;
  }

  /* ------------------------- 해 (解) — 긋는 방향 참격 · 사거리 무제한 ------------------------- */
  _cast_dismantle(tech, opts = {}) {
    const aim = this._centerAim(this._o, this._d);
    const origin = this._o.clone();
    const forward = this._d.clone(); // v4 — 모든 참격은 화면 정중앙 조준점 방향으로 고정
    const P = tech.params, D = tech.destruction;

    // 사용자가 그은 방향은 오직 참격 칼날의 시각적 기울기(roll)에만 사용 (발사 궤적 불변)
    const baseAngle = Number.isFinite(opts.angle) ? opts.angle : rand(-Math.PI, Math.PI);

    this.player.playCastPose(tech.pose, tech.color, 0.55);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, 0.12);
    this.player.addShake(tech.camera.shake);
    this._recordCast(tech.id, origin, forward, { centerAim: true, roll: baseAngle, angle: baseAngle });

    const self = this;
    const cuts = P.cuts;
    for (let i = 0; i < cuts; i++) {
      this._after(i * 0.045, () => {
        // 방향 왜곡 0 — 모든 참격이 화면 정중앙 조준점 방향(forward) 그대로 날아간다
        const d = forward.clone();
        const start = new THREE.Vector3().copy(origin).addScaledVector(d, 2.0);
        const hit = self.raycastAim(start, d, MAX_RANGE);
        const dist = hit ? hit.dist : MAX_RANGE;
        const end = new THREE.Vector3().copy(start).addScaledVector(d, hit ? dist + 2.4 : dist);

        if (hit) {
          self.destruction.cutAlongSegment(start, end, P.width, {
            force: D.force, debris: D.debris, dust: D.dust, kind: 'cut', dir: d
          });
          self._flashLight(hit.point, 0xfff2ee, 46, 0.32, 30);
          self.destruction.spawnFlash(hit.point, 0.35, 2.4, 0xffffff, 0.18, 0.85);
        }

        // 비행 참격 아크 (칼날 기울기 roll 만 손 스와이프 방향을 따름)
        const roll = baseAngle + (i % 2 ? rand(-0.06, 0.06) : 0);
        const len = rand(9, 17) * (i === cuts - 1 ? 1.2 : 1);
        const speed = Math.max(90, dist / 0.22);
        self._spawnTravelSlash(start, d, dist, roll, 0xfff6f2, tech.color2, len, rand(1.3, 2.4), Math.min(0.6, Math.max(0.18, dist / speed)), 0.055 * i);
        // 보조 얇은 아크
        self._spawnTravelSlash(start, d, dist * 0.92, roll + rand(0.25, 0.5), 0xffd9d4, tech.color, len * 0.8, 1.1, 0.26, 0.08 * i + 0.03);

        // 경로 위 스파크 (충돌 지점까지, 너무 멀면 90m까지만 샘플)
        const sparkDist = Math.min(dist, 90);
        for (let k = 0; k < 16; k++) {
          const tt = rand(0.05, 1) * sparkDist;
          const px = start.x + d.x * tt, py = Math.max(0.4, start.y + d.y * tt), pz = start.z + d.z * tt;
          self.destruction.spawnGlow(px, py, pz, {
            color: k % 2 ? 0xffffff : tech.color2, vx: rand(-3, 3), vy: rand(-1, 4), vz: rand(-3, 3),
            life: rand(0.25, 0.6), size0: rand(0.35, 0.8), size1: 0.03, alpha: 0.95, drag: 2, gravity: 0
          });
        }
        if (i > 0) self.audio.slash(1.15);
        self.player.addShake(0.1);
      });
    }
  }

  /** 카메라 평면에 수직으로 서서 진행 방향(d)으로 날아가는 크레센트 참격 */
  _spawnTravelSlash(start, dir, dist, roll, colorA, colorB, length, width, life = 0.25, delay = 0) {
    const mesh = this._makeSlash(colorA, colorB, 1);
    mesh.quaternion.copy(this.camera.quaternion);
    mesh.rotateZ(roll);
    mesh.scale.set(length, width, 1);
    mesh.position.copy(start);
    mesh.visible = delay <= 0;
    this.root.add(mesh);
    const travel = Math.min(dist, 140); // 시각 비행은 최대 140m까지만 (그 이상은 보이지 않음)
    const speed = travel / Math.max(0.05, life);
    let t = -delay;
    let traveled = 0;
    const fx = {
      update: (dt) => {
        t += dt;
        if (t < 0) return true;
        if (!mesh.visible) mesh.visible = true;
        const step = Math.min(travel - traveled, speed * dt);
        traveled += Math.max(0, step);
        mesh.position.copy(start).addScaledVector(dir, traveled);
        const k = Math.min(1, t / life);
        const out = Math.min(1, traveled / Math.max(0.01, travel));
        mesh.scale.set(length * (1 + out * 0.35), width * (1 - k * 0.55), 1);
        mesh.material.uniforms.uOpacity.value = Math.pow(1 - k, 1.15);
        return t < life;
      },
      dispose: () => { this.root.remove(mesh); mesh.material.dispose(); }
    };
    this.effects.push(fx);
    return fx;
  }

  /** (호환용) 고정 위치 크레센트 */
  spawnSlashFx(pos, colorA, colorB, length, width, angle, life = 0.26, delay = 0) {
    const mesh = this._makeSlash(colorA, colorB, 1);
    mesh.position.copy(pos);
    mesh.quaternion.copy(this.camera.quaternion);
    mesh.rotateZ(angle);
    mesh.scale.set(length * 1.05, width, 1);
    mesh.visible = delay <= 0;
    this.root.add(mesh);
    let t = -delay;
    const fx = {
      update: (dt) => {
        t += dt;
        if (t < 0) return true;
        if (!mesh.visible) mesh.visible = true;
        const k = Math.min(1, t / life);
        mesh.scale.set(length * (1 + k * 0.25), width * (1 - k * 0.5), 1);
        mesh.material.uniforms.uOpacity.value = Math.pow(1 - k, 1.2);
        return t < life;
      },
      dispose: () => { this.root.remove(mesh); mesh.material.dispose(); }
    };
    this.effects.push(fx);
    return fx;
  }

  /* ------------------------- 팔 (捌) — 사거리 무제한 ------------------------- */
  _cast_cleave(tech) {
    const aim = this._centerAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone();
    const P = tech.params, D = tech.destruction;
    this._recordCast(tech.id, origin, dir, { centerAim: true });

    // 손가락이 향한 방향으로 날아가 처음 부딪히는 지점 (건물·도로·프롭·주령)
    const hit = this.raycastAim(origin, dir, MAX_RANGE);
    const center = hit ? hit.point.clone() : origin.clone().addScaledVector(dir, MAX_RANGE);
    center.addScaledVector(dir, hit ? 1.2 : 0);
    if (center.y < 1.4) center.y = 1.4;

    this.player.playCastPose(tech.pose, tech.color, 0.9);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, 0.2);
    this.player.addShake(tech.camera.shake);

    // 조준선 잔상 (가리킨 방향 표시)
    const streak = this._makeBeam(tech.color, 0.4);
    streak.position.copy(origin).addScaledVector(dir, 0.4);
    streak.quaternion.setFromUnitVectors(Z_AXIS, dir);
    streak.scale.set(0.1, 0.1, Math.max(0.1, origin.distanceTo(center)));
    this.root.add(streak);
    let streakT = 0;
    this.effects.push({
      update: (dt) => { streakT += dt; streak.material.opacity = 0.4 * Math.max(0, 1 - streakT / 0.22); return streakT < 0.24; },
      dispose: () => { this.root.remove(streak); streak.material.dispose(); }
    });

    const self = this;
    for (let h = 0; h < P.hits; h++) {
      this._after(h * P.interval, () => {
        if (hit) self._flashLight(center, tech.color, 42, 0.3, 28);
        const axes = [
          new THREE.Vector3(rand(-1, 1), rand(-0.8, 0.8), rand(-1, 1)).normalize(),
          new THREE.Vector3(rand(-1, 1), rand(-0.6, 0.6), rand(-1, 1)).normalize()
        ];
        for (const ax of axes) {
          const len = rand(7, 12);
          const p0 = new THREE.Vector3().copy(center).addScaledVector(ax, -len / 2);
          const p1 = new THREE.Vector3().copy(center).addScaledVector(ax, len / 2);
          p0.y = Math.max(0.5, p0.y); p1.y = Math.max(0.5, p1.y);
          if (hit) {
            self.destruction.cutAlongSegment(p0, p1, 1.5, {
              force: D.force, debris: D.debris, dust: D.dust, kind: 'cleave'
            });
          }
          const ang = Math.atan2(ax.y, ax.x) * 0.5 + rand(-0.6, 0.6);
          self.spawnSlashFx(new THREE.Vector3().copy(center).addScaledVector(ax, rand(-1.5, 1.5)), 0xffffff, tech.color2, len * 1.05, rand(1.6, 2.8), ang, 0.24);
          self.spawnSlashFx(new THREE.Vector3().copy(center).addScaledVector(ax, rand(-2.5, 2.5)), tech.color, 0xffd9d4, len * 0.8, rand(1.0, 1.8), ang + rand(0.3, 0.9), 0.22);
        }
        for (let k = 0; k < 14; k++) {
          self.destruction.spawnGlow(center.x + rand(-3, 3), Math.max(0.4, center.y + rand(-3, 3)), center.z + rand(-3, 3), {
            color: k % 2 ? 0xffffff : 0xff4b5c, vx: rand(-7, 7), vy: rand(-2, 8), vz: rand(-7, 7),
            life: rand(0.3, 0.65), size0: rand(0.4, 0.9), size1: 0.04, alpha: 1, drag: 2.2, gravity: 1
          });
        }
        self.audio.slash(0.95 + h * 0.03);
        self.player.addShake(0.16);
        if (h === P.hits - 1 && hit) {
          self.destruction.blastSphere(center, D.radius * 0.72, { force: 20, debris: 1.4, dust: 1.0, kind: 'cleave' });
          self.destruction.spawnFlash(center, 0.8, 5, 0xffd7d2, 0.22, 0.85);
          self.destruction.spawnRing(center, 0.6, D.radius * 1.7, tech.color, 0.5, 0.85);
          self.player.addShake(0.35);
        }
      });
    }
  }

  /* ------------------------- 공간참 (空) — 정중앙 발사 · 사거리 무제한 ------------------------- */
  _cast_space(tech, opts = {}) {
    const aim = this._centerAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone(); // 발사 궤적은 항상 화면 정중앙 고정
    const P = tech.params, D = tech.destruction;
    // 스와이프 방향은 균열·참격의 시각적 기울기(roll)에만 반영
    const roll = Number.isFinite(opts.angle) ? opts.angle : rand(-0.35, 0.35);

    this.player.playCastPose(tech.pose, tech.color, 0.75);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, 0.4);
    this.player.addShake(tech.camera.shake);
    this._recordCast(tech.id, origin, dir, { centerAim: true, roll, angle: roll });

    const start = new THREE.Vector3().copy(origin).addScaledVector(dir, 2.2);
    const hit = this.raycastAim(start, dir, MAX_RANGE);
    const dist = hit ? hit.dist : MAX_RANGE;
    const end = new THREE.Vector3().copy(start).addScaledVector(dir, hit ? dist + 2.6 : dist);
    const hitPoint = hit ? hit.point.clone() : end.clone();

    // 1) 공간 균열선 — 기울기 roll 로 회전한 거대 참격 평면이 정면으로 날아간다
    this._spawnTravelSlash(start, dir, dist, roll, 0xff2a2a, 0xffd0d0, rand(24, 30), 4.6, Math.min(0.55, Math.max(0.22, dist / 150)), 0);
    this._spawnTravelSlash(start, dir, dist, roll + 0.05, 0x120308, 0xff5544, rand(20, 26), 3.2, 0.44, 0.02);
    this._spawnTravelSlash(start, dir, dist * 0.96, roll - 0.07, 0xffffff, 0xff8a80, rand(16, 22), 2.2, 0.38, 0.04);

    // 2) 경로 위 절단 — 처음 닿는 지점(주령·건물·기둥·지면)에서 종료
    if (hit) {
      this.destruction.cutAlongSegment(start, end, P.width, { force: D.force, debris: D.debris, dust: D.dust, kind: 'space', dir });
      this.destruction.blastSphere(hitPoint, D.radius * 0.8, { force: D.force * 0.7, debris: D.debris * 0.6, dust: D.dust, kind: 'space', dir });
      this.destruction.spawnFlash(hitPoint, 1.0, 7.5, 0xffe0e0, 0.3, 0.95);
      this.destruction.spawnRing(hitPoint, 0.8, D.radius * 2.4, 0xff2a2a, 0.6, 0.9);
      this.destruction.spawnRing(hitPoint, 0.4, D.radius * 1.5, 0xffffff, 0.45, 0.7);
      this._flashLight(hitPoint, 0xff3020, 90, 0.45, 46);
      // 절단면을 따라 회전한 균열 데칼
      this.spawnSlashFx(hitPoint, 0xffffff, 0xff4a3a, rand(22, 30), rand(3.0, 4.4), roll, 0.34);
      this.spawnSlashFx(hitPoint, 0x120308, 0xff3020, rand(18, 25), rand(2.2, 3.2), roll + 0.04, 0.3);
    }
    // 허공에도 균열 잔상
    for (let k = 0; k < 5; k++) {
      const p = new THREE.Vector3().copy(origin).addScaledVector(dir, Math.min(dist, 2.2 + (0.18 + k * 0.16) * 70));
      this._flashLight(p, 0xff3020, 30, 0.25, 20);
    }
    this.player.addShake(0.35);
  }

  /* ------------------------- 개 (開) — 사거리 무제한 ------------------------- */
  _cast_fuga(tech) {
    const aim = this._centerAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone();
    const P = tech.params, D = tech.destruction;
    const castT = P.castTime;
    this._recordCast(tech.id, origin, dir, { centerAim: true });

    this.player.playCastPose(tech.pose, tech.color, castT + 0.5);
    this.audio.play(tech.sound);
    if (this.audio.fugaDraw) this.audio.fugaDraw();
    this.player.kickFov(tech.camera.fov, castT + 0.3);
    this.player.addShake(0.15);
    this.setFugaCharge(0);

    // 화살(불꽃) 비주얼 — 섬광 코어 + 외곽 헤일로
    const arrow = new THREE.Group();
    const shaft = this._makeBeam(0xffb14a, 0.95);
    shaft.scale.set(0.16, 0.16, 2.0);
    arrow.add(shaft);
    const tip = this._makeOrb(0xff7a1a, 0xffe9bf, 1);
    tip.scale.setScalar(0.45);
    tip.position.z = -2.0;
    arrow.add(tip);
    const halo = this._makeOrb(0xff7a1a, 0xffe0a3, 0.55);
    halo.scale.setScalar(1.2);
    halo.position.z = -1.9;
    arrow.add(halo);
    const tipCore = this._makeOrb(0xffffff, 0xfff2c2, 0.9);
    tipCore.scale.setScalar(0.22);
    tipCore.position.z = -2.0;
    arrow.add(tipCore);
    arrow.quaternion.setFromUnitVectors(Z_AXIS, dir);
    const holdPos = new THREE.Vector3().copy(origin).addScaledVector(dir, 1.5);
    holdPos.y -= 0.12;
    arrow.position.copy(holdPos);
    arrow.scale.setScalar(0.01);
    this.root.add(arrow);

    this._flashLight(holdPos, tech.color, 40, 0.4, 22);

    let phase = 'charge';
    let t = 0;
    let travel = 0;
    let fade = 0;
    let trailT = 0;
    let lightT = 0;
    const fireOrigin = new THREE.Vector3();
    const self = this;

    const fx = {
      update: (dt) => {
        t += dt;
        if (phase === 'charge') {
          const k = Math.min(1, t / castT);
          arrow.scale.setScalar(0.35 + k * 0.8);
          arrow.position.set(
            origin.x + dir.x * (1.4 + k * 0.4),
            origin.y + dir.y * (1.4 + k * 0.4) - 0.1,
            origin.z + dir.z * (1.4 + k * 0.4)
          );
          tip.scale.setScalar(0.4 + Math.sin(t * 34) * 0.08 + k * 0.2);
          tipCore.scale.setScalar(0.18 + k * 0.14 + Math.sin(t * 44) * 0.03);
          halo.material.uniforms.uTime.value = t * 8;
          for (let i = 0; i < 2; i++) {
            self.destruction.spawnGlow(arrow.position.x + rand(-0.6, 0.6), arrow.position.y + rand(-0.6, 0.6), arrow.position.z + rand(-0.6, 0.6), {
              color: i % 2 ? 0xffd27a : 0xff7a1a, vx: rand(-1, 1), vy: rand(0.5, 2.5), vz: rand(-1, 1),
              life: rand(0.25, 0.5), size0: rand(0.3, 0.6), size1: 0.03, alpha: 0.95, drag: 2, gravity: -2
            });
          }
          if (t >= castT) {
            phase = 'fly';
            fireOrigin.set(origin.x, origin.y, origin.z).addScaledVector(dir, 2.2);
            arrow.position.copy(fireOrigin);
            arrow.scale.setScalar(1.25);
            travel = 0;
            self.player.addShake(0.2);
            self.audio.boom(0.4, { f0: 200, f1: 70, dur: 0.4, noiseF0: 3000, noiseF1: 600 });
            self._flashLight(fireOrigin, 0xff8a2a, 90, 0.5, 45);
          }
          return true;
        }

        if (phase === 'fly') {
          const step = P.speed * dt;
          const prevPos = _tmpV.copy(arrow.position);
          // 충돌 판정: 건물/도로/프롭/보스 — 없으면 1,000m까지 직진 후 우주 이탈로 조용히 회수
          const w = self.world && self.world.raycast ? self.world.raycast(prevPos, dir, step + 0.01) : null;
          let hitPoint = w ? w.point.clone() : null;
          const nearBosses = self.hooks.getBosses ? self.hooks.getBosses(prevPos, step + 24) : [];
          for (const b of nearBosses) {
            if (!b || !b.alive || b.dying) continue;
            const bx = b.group.position.x, bz = b.group.position.z;
            const cy = b.group.position.y + (b.body ? b.body.position.y : 0) + (b.chestY || 2.6);
            const r1 = (b.radius || 2.4) * 1.2;
            let bt = -1;
            const t1 = raySphere(prevPos.x, prevPos.y, prevPos.z, dir.x, dir.y, dir.z, bx, cy, bz, r1);
            const t2 = raySphere(prevPos.x, prevPos.y, prevPos.z, dir.x, dir.y, dir.z, bx, Math.max(0.6, cy * 0.42), bz, r1 * 0.95);
            if (t1 >= 0) bt = t1;
            if (t2 >= 0 && (bt < 0 || t2 < bt)) bt = t2;
            if (bt >= 0 && bt <= step + 1.0) {
              const pt = prevPos.clone().addScaledVector(dir, Math.min(bt, step));
              if (!hitPoint || pt.distanceTo(prevPos) < hitPoint.distanceTo(prevPos)) hitPoint = pt;
            }
          }

          const endTravel = hitPoint ? Math.max(0, Math.min(step, prevPos.distanceTo(hitPoint))) : step;
          travel += endTravel;
          arrow.position.copy(prevPos).addScaledVector(dir, endTravel);
          const pos = arrow.position;
          arrow.rotation.z += dt * 3;

          // 불꽃 꼬리 + 연기 궤적
          for (let i = 0; i < 4; i++) {
            self.destruction.spawnGlow(pos.x + rand(-0.35, 0.35), pos.y + rand(-0.35, 0.35), pos.z + rand(-0.35, 0.35), {
              color: i === 0 ? 0xfff0b8 : (i === 1 ? 0xffb14a : 0xff6a1a),
              vx: -dir.x * rand(2, 8) + rand(-1, 1), vy: rand(0, 2.5), vz: -dir.z * rand(2, 8) + rand(-1, 1),
              life: rand(0.3, 0.75), size0: rand(0.45, 1.0), size1: 0.05, alpha: 0.95, drag: 1.6, gravity: -1.5
            });
          }
          trailT += dt;
          if (trailT > 0.045) {
            trailT = 0;
            self.destruction.spawnDust(pos.x, pos.y, pos.z, { color: 0x6b5f57, life: rand(0.8, 1.4), size0: 0.9, size1: 3.8, alpha: 0.38, drag: 1.2, gravity: 0.4 });
          }
          lightT -= dt;
          if (lightT <= 0) { lightT = 0.08; self._flashLight(pos, 0xff7a1a, 80, 0.24, 40); }

          if (hitPoint || travel >= MAX_RANGE) {
            if (hitPoint) {
              const impactPos = hitPoint.clone();
              if (impactPos.y < 1.2) impactPos.y = 1.2;
              self._fugaExplode(impactPos, tech, dir);
            }
            phase = 'fade';
            fade = 0;
            arrow.visible = false;
          }
          return true;
        }

        fade += dt;
        return fade < 2.6;
      },
      dispose: () => {
        self.root.remove(arrow);
        shaft.material.dispose(); tip.material.dispose(); halo.material.dispose(); tipCore.material.dispose();
      }
    };
    this.effects.push(fx);
  }

  _fugaExplode(pos, tech, dir) {
    const D = tech.destruction;
    const R = tech.params.explosionRadius;
    const self = this;

    this._fugaExplodeCount = (this._fugaExplodeCount || 0) + 1;
    this._pillarCount += 3;
    this.lastExplosion = { x: pos.x, y: pos.y, z: pos.z, radius: R, kind: 'fireball' };
    this._log('fugaExplode', { x: pos.x, y: pos.y, z: pos.z, radius: R });

    // ── v4: 거대 불기둥 (수직 화염 기둥 3겹 + 불티 상승) ──
    const pillarBase = new THREE.Vector3(pos.x, 0.15, pos.z);
    const upVec = new THREE.Vector3(0, 1, 0);
    const mkPillar = (radius, height, color, color2, life) => {
      const beam = this._makeBeam(color, 0.92);
      beam.position.copy(pillarBase);
      beam.quaternion.setFromUnitVectors(Z_AXIS, upVec);
      beam.scale.set(radius, radius, height);
      this.root.add(beam);
      const core = this._makeBeam(color2, 0.88);
      core.position.copy(pillarBase);
      core.quaternion.copy(beam.quaternion);
      core.scale.set(radius * 0.45, radius * 0.45, height * 1.12);
      this.root.add(core);
      let pt = 0;
      this.effects.push({
        update: (dt) => {
          pt += dt;
          const k = Math.min(1, pt / life);
          const grow = 1 - Math.pow(1 - Math.min(1, pt / 0.16), 2);
          const h = height * (0.35 + 0.65 * grow) * (1 + k * 0.12);
          const taper = Math.max(0.01, 1 - k * 0.82);
          beam.scale.set(radius * (0.45 + 0.75 * grow) * taper, radius * (0.45 + 0.75 * grow) * taper, h);
          core.scale.set(radius * 0.4 * taper, radius * 0.4 * taper, h * 1.1);
          beam.material.opacity = 0.92 * Math.pow(1 - k, 1.3);
          core.material.opacity = 0.88 * Math.pow(1 - k, 1.8);
          return pt < life;
        },
        dispose: () => { this.root.remove(beam, core); beam.material.dispose(); core.material.dispose(); }
      });
    };
    mkPillar(3.4, 30, 0xff7a1a, 0xfff2c2, 1.35);
    mkPillar(2.1, 21, 0xffb347, 0xffffff, 0.95);
    mkPillar(1.2, 14, 0xff4a1c, 0xffd68a, 0.7);
    // 수직 불기둥 위로 뿜어지는 불티
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * Math.PI * 2, rr = rand(0.2, 2.6);
      this.destruction.spawnGlow(pos.x + Math.cos(a) * rr, rand(0.5, 4), pos.z + Math.sin(a) * rr, {
        color: i % 3 === 0 ? 0xfff2c2 : (i % 3 === 1 ? 0xffb14a : 0xff5a1a),
        vx: Math.cos(a) * rand(0.5, 3), vy: rand(14, 34), vz: Math.sin(a) * rand(0.5, 3),
        life: rand(0.7, 1.6), size0: rand(0.9, 2.4), size1: 0.08, alpha: 1, drag: 0.4, gravity: -3
      });
    }

    this.destruction.blastSphere(pos, R, { force: D.force, debris: D.debris, dust: D.dust, dir, kind: 'fireball' });
    const g = { x: pos.x, y: 0, z: pos.z };
    this.destruction.scorch(g, 13);
    this.destruction.crater(g, 8);
    this.destruction.spawnFlash(pos, 2.5, 18, 0xffd28a, 0.5, 1.0);
    this.destruction.spawnFlash(pos, 1.5, 10, 0xff7a1a, 0.32, 0.95);
    this.destruction.spawnFlash(pos, 1.0, 6, 0xfff6dc, 0.2, 1.0);
    this.destruction.spawnRing(pos, 2, R * 1.25, 0xff8a2a, 0.95, 0.95);
    this.destruction.spawnRing(pos, 1, R * 0.9, 0xffd68a, 0.7, 0.85);
    this.destruction.spawnRing(pos, 0.5, R * 1.9, 0xffffff, 0.5, 0.55);
    this.destruction.spawnRing({ x: pos.x, y: 0.12, z: pos.z }, 2, R * 1.55, 0xff6a1a, 1.15, 0.7);
    this._flashLight(pos, 0xff8a2a, 160, 0.9, 85);

    // 백열 화염구 코어 (다층)
    const fireCore = this._makeOrb(0xff7a1a, 0xfff2c2, 1);
    fireCore.position.copy(pos);
    fireCore.scale.setScalar(2);
    this.root.add(fireCore);
    let coreT = 0;
    this.effects.push({
      update: (dt) => {
        coreT += dt;
        const k = Math.min(1, coreT / 0.55);
        fireCore.scale.setScalar(2 + k * R * 0.55);
        fireCore.material.uniforms.uTime.value = coreT * 7;
        fireCore.material.uniforms.uOpacity.value = Math.pow(1 - k, 1.8);
        return coreT < 0.6;
      },
      dispose: () => { this.root.remove(fireCore); fireCore.material.dispose(); }
    });

    // 불기둥 + 연기 (초기 폭발)
    for (let i = 0; i < 80; i++) {
      const a = Math.random() * Math.PI * 2, b = rand(-0.5, 1.2);
      const sp = rand(6, 32);
      this.destruction.spawnGlow(pos.x + rand(-2, 2), Math.max(0.4, pos.y + rand(-1.5, 2)), pos.z + rand(-2, 2), {
        color: i % 3 === 0 ? 0xfff2c2 : (i % 3 === 1 ? 0xffb14a : 0xff6420),
        vx: Math.cos(a) * sp, vy: b * sp * 0.7 + 5, vz: Math.sin(a) * sp,
        life: rand(0.5, 1.5), size0: rand(0.8, 2.2), size1: 0.06, alpha: 1, drag: 1.8, gravity: 4
      });
    }
    for (let i = 0; i < 26; i++) {
      this.destruction.spawnDust(pos.x + rand(-6, 6), rand(1, 5), pos.z + rand(-6, 6), {
        color: 0x3a3532, life: rand(1.6, 3.4), size0: rand(2.5, 4), size1: rand(9, 16), alpha: 0.6, vy: rand(1.2, 3.2), drag: 1.0, gravity: 0.5
      });
    }

    // 불꽃 버섯구름 (줄기 + 갓) — 1.6초간 상승
    let mt = 0;
    this.effects.push({
      update: (dt) => {
        mt += dt;
        if (mt > 1.7) return false;
        const k = mt / 1.7;
        const stemH = 2 + k * 11;
        // 줄기
        for (let i = 0; i < 3; i++) {
          self.destruction.spawnDust(pos.x + rand(-1.3, 1.3), pos.y + stemH + rand(-1, 1.2), pos.z + rand(-1.3, 1.3), {
            color: i % 2 ? 0x5a4536 : 0x8a5a34, life: rand(0.8, 1.5), size0: 2.2, size1: rand(6, 10), alpha: 0.5 * (1 - k * 0.7), vy: rand(1.5, 3.2), drag: 0.9, gravity: 0.2
          });
        }
        // 갓 (원형으로 퍼지는 연기)
        if (mt > 0.22) {
          const capR = 3.5 + k * 11;
          for (let i = 0; i < 6; i++) {
            const a = Math.random() * Math.PI * 2;
            const cx = pos.x + Math.cos(a) * capR * rand(0.75, 1.05);
            const cz = pos.z + Math.sin(a) * capR * rand(0.75, 1.05);
            const cy = pos.y + 6 + k * 8 + rand(-1.2, 1.2);
            self.destruction.spawnDust(cx, cy, cz, {
              color: i % 3 === 0 ? 0xff8a3a : (i % 3 === 1 ? 0x5a4a42 : 0x7a5442),
              life: rand(1.0, 1.9), size0: 2.4, size1: rand(7, 12), alpha: 0.52 * (1 - k * 0.6),
              vx: Math.cos(a) * rand(2, 5), vy: rand(0.6, 2.2), vz: Math.sin(a) * rand(2, 5), drag: 1.1, gravity: 0.15
            });
          }
          // 갓 아래 잔불
          if (Math.random() < 0.8) {
            const a = Math.random() * Math.PI * 2;
            self.destruction.spawnGlow(pos.x + Math.cos(a) * capR * 0.9, pos.y + 4 + k * 8, pos.z + Math.sin(a) * capR * 0.9, {
              color: Math.random() < 0.5 ? 0xff9a2a : 0xff5a1a, vx: Math.cos(a) * 2, vy: rand(1, 3), vz: Math.sin(a) * 2,
              life: rand(0.4, 0.9), size0: rand(0.6, 1.3), size1: 0.05, alpha: 0.9 * (1 - k * 0.5), drag: 1.2, gravity: -0.5
            });
          }
        }
        return true;
      },
      dispose: () => {}
    });

    // 잔열: 몇 초간 불꽃/연기 지속
    let emberT = 0;
    const emberFx = {
      update: (dt) => {
        emberT += dt;
        if (emberT > 2.8) return false;
        const k = 1 - emberT / 2.8;
        if (Math.random() < 0.8) {
          self.destruction.spawnGlow(pos.x + rand(-4, 4) * k, rand(0.4, 2.5), pos.z + rand(-4, 4) * k, {
            color: Math.random() < 0.5 ? 0xffa53a : 0xff5a1a, vx: rand(-1, 1), vy: rand(1.5, 4.5), vz: rand(-1, 1),
            life: rand(0.4, 0.9), size0: rand(0.5, 1.3), size1: 0.04, alpha: 0.9 * k + 0.1, drag: 1.2, gravity: -1
          });
        }
        if (Math.random() < 0.5) {
          self.destruction.spawnDust(pos.x + rand(-2.5, 2.5), rand(1.5, 4), pos.z + rand(-2.5, 2.5), {
            color: 0x4a4542, life: rand(1.4, 2.6), size0: 1.6, size1: rand(5, 9), alpha: 0.4 * k, vy: rand(1.4, 3), drag: 0.8, gravity: 0.5
          });
        }
        return true;
      },
      dispose: () => {}
    };
    this.effects.push(emberFx);

    this.player.addShake(1.25);
    this.player.kickFov(6, 0.1);
    this.audio.boom(1.15, { f0: 100, f1: 22, dur: 1.8, noiseF0: 2400, noiseF1: 60 });
    if (this.audio.fugaBlast) this.audio.fugaBlast();
  }

  /* ------------------------- 개 조준 오라/차지 연출 ------------------------- */
  setFugaCharge(level) {
    const lv = clamp(level | 0, 0, 2);
    if (lv === this.fugaCharge) return;
    this.fugaCharge = lv;
    if (lv === 0) {
      if (this._chargeOrb) { this.root.remove(this._chargeOrb); this._chargeOrb = null; }
      if (this._chargeRing) { this.root.remove(this._chargeRing); this._chargeRing = null; }
      return;
    }
    if (!this._chargeOrb) {
      this._chargeOrb = this._makeOrb(0xff7a1a, 0xffe0a3, 0.9);
      this.root.add(this._chargeOrb);
    }
    if (!this._chargeRing) {
      this._chargeRing = this._makeTorus(0xffb14a, 0.8, true);
      this.root.add(this._chargeRing);
    }
    this._chargeT = 0;
  }

  _updateFugaCharge(dt) {
    if (!this.fugaCharge || !this._chargeOrb) return;
    const lv = this.fugaCharge;
    this._chargeT += dt;
    const aim = this._centerAim(this._o, this._d);
    const p = _tmpV3.copy(this._o).addScaledVector(this._d, 2.0);
    const wob = lv === 2 ? 0.16 : 0.08;
    p.x += rand(-wob, wob); p.y += rand(-wob, wob); p.z += rand(-wob, wob);
    const sc = lv === 2 ? 0.55 : 0.32;
    this._chargeOrb.position.copy(p);
    this._chargeOrb.scale.setScalar(sc * (1 + Math.sin(this._chargeT * 18) * 0.08));
    this._chargeOrb.material.uniforms.uTime.value = this._chargeT * 6;
    this._chargeRing.position.copy(p);
    this._chargeRing.quaternion.copy(this.camera.quaternion);
    this._chargeRing.scale.setScalar(lv === 2 ? 1.5 : 1.0);
    this._chargeRing.material.opacity = 0.7 + 0.25 * Math.sin(this._chargeT * 14);
    if (Math.random() < (lv === 2 ? 1 : 0.5)) {
      const a = Math.random() * Math.PI * 2;
      this.destruction.spawnGlow(p.x + Math.cos(a) * 0.8, p.y + Math.sin(a * 1.3) * 0.6, p.z + Math.sin(a) * 0.8, {
        color: lv === 2 ? 0xffd27a : 0xff9a3a, vx: (p.x - (p.x + Math.cos(a) * 0.8)) * 3, vy: 0.5, vz: (p.z - (p.z + Math.sin(a) * 0.8)) * 3,
        life: 0.3, size0: 0.42, size1: 0.04, alpha: 0.95, drag: 0.8, gravity: 0
      });
    }
  }

  /* ================================================================ */
  /*  도메인 업데이트 / 종료                                            */
  /* ================================================================ */
  _updateDomain(dt) {
    const d = this.domain;
    if (!d) return;

    if (d.type === 'void') {
      d.startT += dt;
      d.mat.uniforms.uTime.value += dt;
      const grow = Math.min(1, d.startT / 0.9);
      const growEase = 1 - Math.pow(1 - grow, 3);
      d.dome.scale.setScalar(Math.max(0.05, d.radius * growEase));
      d.innerGlow.material.uniforms.uTime.value += dt;

      if (d.infoRings) {
        const fadeK = d.ending ? Math.max(0, 1 - d.fade / 0.8) : Math.min(1, d.startT / 0.6);
        for (let i = 0; i < d.infoRings.length; i++) {
          const r = d.infoRings[i];
          r.material.opacity = (0.34 - i * 0.06) * fadeK;
          r.rotation.z += dt * (0.5 + i * 0.35) * (i % 2 ? -1 : 1);
          r.rotation.y += dt * (0.3 + i * 0.22);
        }
      }

      if (!d.ending) {
        d.timer -= dt;
        d.mat.uniforms.uFade.value = Math.min(1, d.startT / 0.35);
        d.innerGlow.material.uniforms.uOpacity.value = 0.12 * growEase;

        d.pulseT -= dt;
        if (d.pulseT <= 0) {
          d.pulseT = 1.5;
          const p = this.player.getPosition();
          this.destruction.spawnRing({ x: d.center.x, y: 0.15, z: d.center.z }, d.radius * 0.25, d.radius, 0x8a6bff, 1.4, 0.45);
          this.destruction.spawnRing({ x: p.x, y: p.y + 0.1, z: p.z }, 1.2, 9, 0xb79bff, 1.0, 0.5);
          for (let i = 0; i < 16; i++) {
            const a = Math.random() * Math.PI * 2;
            const rr = rand(3, 22);
            this.destruction.spawnGlow(d.center.x + Math.cos(a) * rr, rand(0.5, 11), d.center.z + Math.sin(a) * rr, {
              color: i % 3 === 0 ? 0xffffff : (i % 3 === 1 ? 0xbfa4ff : 0x7a5cff), vx: rand(-0.5, 0.5), vy: rand(0.5, 2.5), vz: rand(-0.5, 0.5),
              life: rand(1.2, 2.6), size0: rand(0.3, 0.8), size1: 0.03, alpha: 0.9, drag: 0.4, gravity: 0.1
            });
          }
        }
        d.stunT -= dt;
        if (d.stunT <= 0) {
          d.stunT = 1.8;
          this.destruction.onHitBosses && this.destruction.onHitBosses(d.center, d.radius, { kind: 'void', force: 0 });
        }

        if (d.timer <= 0) {
          d.ending = true;
          d.fade = 0;
          this._log('domainEnding', { domainType: 'void', reason: 'auto' });
        }
      } else {
        d.fade += dt;
        const k = Math.min(1, d.fade / 0.8);
        d.mat.uniforms.uFade.value = 1 - k;
        d.innerGlow.material.uniforms.uOpacity.value = 0.12 * (1 - k);
        if (k >= 1) {
          this._disposeDomain();
        }
      }
      return;
    }

    if (d.type === 'shrine') {
      if (d.riseT < 1.25) {
        d.riseT += dt;
        const k = Math.min(1, d.riseT / 1.2);
        const ease = 1 - Math.pow(1 - k, 3);
        d.shrine.position.y = -18 + ease * 18;
        if (Math.random() < 0.6) {
          this.destruction.spawnDust(d.center.x + rand(-10, 10), rand(0.5, 3), d.center.z + rand(-10, 10), {
            color: 0x5c4a44, life: rand(1.2, 2.4), size0: 2.5, size1: rand(8, 13), alpha: 0.55, vy: rand(0.6, 2), drag: 1.2, gravity: 0.3
          });
        }
      }
      const curY = d.shrine.position.y;

      if (!d.ending) {
        d.timer -= dt;

        // 연속 참격
        d.slashT -= dt;
        if (d.slashT <= 0) {
          d.slashT = d.tech.params.slashInterval;
          this._shrineSlashTick(d);
        }
        // 주령 경직/타격(영역전개 = 소멸 판정)
        d.stunT -= dt;
        if (d.stunT <= 0) {
          d.stunT = 1.1;
          this.destruction.onHitBosses && this.destruction.onHitBosses(d.center, d.radius, { kind: 'shrine', force: 16 });
        }
        // 불씨
        d.emberT -= dt;
        if (d.emberT <= 0) {
          d.emberT = 0.08;
          const a = Math.random() * Math.PI * 2;
          const rr = rand(4, 26);
          this.destruction.spawnGlow(d.center.x + Math.cos(a) * rr, rand(0.5, 3), d.center.z + Math.sin(a) * rr, {
            color: Math.random() < 0.5 ? 0xff5a3c : 0xffb199, vx: rand(-0.5, 0.5), vy: rand(1.2, 3.2), vz: rand(-0.5, 0.5),
            life: rand(0.8, 1.8), size0: rand(0.25, 0.6), size1: 0.03, alpha: 0.85, drag: 0.5, gravity: -1
          });
        }
        // 핏빛 안개
        d.mistT -= dt;
        if (d.mistT <= 0) {
          d.mistT = 0.12;
          const a = Math.random() * Math.PI * 2;
          const rr = rand(3, 34);
          this.destruction.spawnDust(d.center.x + Math.cos(a) * rr, rand(0.4, 5), d.center.z + Math.sin(a) * rr, {
            color: Math.random() < 0.5 ? 0x8a1418 : 0x5a0a10, life: rand(2.2, 4.2), size0: 3.5, size1: rand(10, 17), alpha: 0.28,
            vx: rand(-0.6, 0.6), vy: rand(0.2, 0.9), vz: rand(-0.6, 0.6), drag: 0.8, gravity: 0.02
          });
        }

        if (d.timer <= 0) {
          d.ending = true;
          d.fade = 0;
          if (d.audioHandle) { try { d.audioHandle.stop(); } catch (e) { /* noop */ } }
          this._log('domainEnding', { domainType: 'shrine', reason: 'auto' });
        }
      } else {
        d.fade += dt;
        const k = Math.min(1, d.fade / 1.1);
        d.shrine.position.y = curY - dt * 16 * (0.4 + k);
        if (Math.random() < 0.7) {
          this.destruction.spawnDust(d.center.x + rand(-10, 10), rand(0.3, 3), d.center.z + rand(-10, 10), {
            color: 0x3a2f2c, life: rand(1.0, 2.0), size0: 2.5, size1: rand(7, 12), alpha: 0.5, vy: rand(0.5, 1.8), drag: 1.2, gravity: 0.3
          });
        }
        if (k >= 1) this._disposeDomain();
      }
    }
  }

  _shrineSlashTick(d) {
    const R = d.radius;
    const center = d.center;
    const playerPos = this.player.getPosition();

    let done = 0;
    const tries = 14;
    for (let i = 0; i < tries && done < 2; i++) {
      const cell = this.world.cells[Math.floor(Math.random() * this.world.cells.length)];
      if (!cell || !cell.alive) continue;
      const dx = cell.x - center.x, dz = cell.z - center.z;
      if (dx * dx + dz * dz > R * R) continue;
      if (cell.y > 45) continue;
      this._shrineCutAt(cell.x, Math.max(1.5, cell.y + rand(-2, 2)), cell.z, d.tech);
      done++;
    }
    if (Math.random() < 0.5) {
      const a = Math.random() * Math.PI * 2;
      const rr = rand(4, 14);
      this._shrineCutAt(playerPos.x + Math.cos(a) * rr, rand(1.5, 4), playerPos.z + Math.sin(a) * rr, d.tech);
    }
    const bosses = this.hooks.getBosses ? this.hooks.getBosses(playerPos, R) : [];
    for (const b of bosses) {
      if (Math.random() < 0.45) {
        const bp = b.group.position;
        this._shrineCutAt(bp.x, bp.y + 2.5, bp.z, d.tech);
      }
    }
    this.audio.slash(0.9 + Math.random() * 0.3);
    this.player.addShake(0.08);
  }

  _shrineCutAt(x, y, z, tech) {
    const vertical = Math.random() < 0.65;
    let ax, ay, az;
    if (vertical) {
      const a = Math.random() * Math.PI * 2;
      ax = Math.cos(a); ay = rand(-0.25, 0.25); az = Math.sin(a);
    } else {
      const a = Math.random() * Math.PI * 2;
      ax = Math.cos(a); ay = rand(-0.7, 0.7); az = Math.sin(a);
    }
    const len = rand(9, 14);
    const p0 = new THREE.Vector3(x - ax * len / 2, Math.max(0.4, y - ay * len / 2), z - az * len / 2);
    const p1 = new THREE.Vector3(x + ax * len / 2, Math.max(0.4, y + ay * len / 2), z + az * len / 2);
    const dir = new THREE.Vector3(ax, ay, az).normalize();
    this.destruction.cutAlongSegment(p0, p1, 1.35, { force: 16, debris: 1.3, dust: 1.0, kind: 'shrine', dir: { x: dir.x, y: dir.y, z: dir.z } });

    const ang = rand(-1.2, 1.2) + (vertical ? 0 : Math.PI / 2 * 0.6);
    const slashPos = new THREE.Vector3(x, y, z);
    this.spawnSlashFx(slashPos, 0xffffff, 0xff7a6a, len, rand(1.6, 2.6), ang, 0.24);
    this.spawnSlashFx(slashPos, 0xffd9d4, 0xff3b30, len * 0.75, rand(1.2, 2.0), ang + rand(0.4, 1.1), 0.26);
    for (let k = 0; k < 14; k++) {
      this.destruction.spawnGlow(x + rand(-2.5, 2.5), Math.max(0.4, y + rand(-2.5, 2.5)), z + rand(-2.5, 2.5), {
        color: k % 2 ? 0xffffff : 0xff5544, vx: rand(-5, 5), vy: rand(-1, 6), vz: rand(-5, 5),
        life: rand(0.25, 0.6), size0: rand(0.35, 0.8), size1: 0.03, alpha: 0.95, drag: 2, gravity: 1
      });
    }
    if (Math.random() < 0.35) {
      this.destruction.spawnDust(x + rand(-1.5, 1.5), y + rand(-1, 1), z + rand(-1.5, 1.5), { color: 0x9c8f88, life: rand(0.8, 1.5), size0: 1.2, size1: 5, alpha: 0.45 });
    }
    if (Math.random() < 0.5) this._flashLight(slashPos, 0xff5a4a, 34, 0.22, 22);
  }

  _endDomain(reason = 'manual') {
    const d = this.domain;
    if (!d) return;
    if (d.ending) return;
    d.ending = true;
    d.fade = 0;
    d.timer = 0;
    if (d.audioHandle) { try { d.audioHandle.stop(); } catch (e) { /* noop */ } }
    this._log('domainEnd', { domainType: d.type, reason });
  }

  _disposeDomain() {
    const d = this.domain;
    if (!d) return;
    if (d.type === 'void') {
      this.root.remove(d.dome);
      this.root.remove(d.innerGlow);
      d.mat.dispose();
      d.innerGlow.material.dispose();
      if (d.infoRings) for (const r of d.infoRings) { this.root.remove(r); r.material.dispose(); }
    } else if (d.type === 'shrine') {
      this.root.remove(d.shrine);
      d.shrine.traverse((o) => {
        if (o.isMesh) {
          o.geometry.dispose();
          if (o.material && o.material.dispose) o.material.dispose();
        }
      });
    }
    this.domain = null;
    if (this.rendererEngine) this.rendererEngine.setMood(null);
    this.hooks.onDomain && this.hooks.onDomain(null);
    this._log('domainDispose', { domainType: d.type });
  }

  /* ================================================================ */
  /*  업데이트 / 리셋                                                  */
  /* ================================================================ */
  /**
   * v4 — update(dt, rawDt): 모든 타이머·이펙트 수명·영역전개 12초 종료를 실시간 rawDt 로 진행.
   *  슬로모션/히트스톱으로 dt 가 아주 작아도 rawDt 가 정상 흐르면 쿨다운·잔상이 고착되지 않습니다.
   */
  update(dt, rawDt) {
    const RDT = Number.isFinite(rawDt) ? Math.max(0, rawDt) : Math.max(0, Number.isFinite(dt) ? dt : 0);
    this.clock += RDT;
    if (this.timers.length) {
      const due = [];
      for (let i = this.timers.length - 1; i >= 0; i--) {
        const tm = this.timers[i];
        tm.t -= RDT;
        if (tm.t <= 0) {
          this.timers.splice(i, 1);
          due.push(tm.fn);
        }
      }
      for (let i = due.length - 1; i >= 0; i--) {
        try { due[i](); } catch (err) { console.error('[Technique timer]', err); }
      }
    }

    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      let alive = true;
      try { alive = fx.update(RDT); } catch (err) { console.error('[Technique fx]', err); alive = false; }
      if (!alive) {
        try { fx.dispose && fx.dispose(); } catch (err) { /* noop */ }
        this.effects.splice(i, 1);
      }
    }

    this._updateInfinity(RDT);
    this._updateDomain(RDT);
    this._updateFugaCharge(RDT);
    this._updateLights(RDT);
  }

  reset() {
    if (this.castGate) this.castGate.reset();
    this.clock = 0;
    this.techCastAt = {};
    this.lastCast = null;
    this.castLog = [];
    this.log = [];
    this.lastExplosion = null;
    this._pillarCount = 0;
    this.timers = [];
    for (const fx of this.effects) { try { fx.dispose && fx.dispose(); } catch (e) { /* noop */ } }
    this.effects = [];
    if (this.infinity) {
      this.root.remove(this.infinity.mesh);
      this.infinity.mat.dispose();
      this.infinity.inner.material.dispose();
      if (this.infinity.halo) this.infinity.halo.material.dispose();
      this.infinity = null;
    }
    if (this.domain) this._disposeDomain();
    this.setFugaCharge(0);
    if (this.fxLights) for (const s of this.fxLights) { s.life = 0; s.light.intensity = 0; s.light.visible = false; }
    if (this.rendererEngine) this.rendererEngine.setMood(null);
    this.hooks.onDomain && this.hooks.onDomain(null);
  }
}
