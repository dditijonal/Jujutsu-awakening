/*
 * JUJUTSU: AWAKENING — 1인칭 플레이어 · v3 (고죠 교복 소매·흰 트림 / 스쿠나 기모노 소매·손등 문신)
 * ==============================================================================
 * · 시야: iPad 터치 드래그(오른쪽 화면) / PC 마우스 PointerLock, 감도 설정 반영
 * · 이동: 왼쪽 화면 가상 조이스틱 / PC WASD, 점프, 비행 토글 + 상승·하강
 * · 1인칭 3D 양손 모델: 캐릭터별 소매·피부·포인트 색, 수인(手印) 포즈 애니메이션, 주력 오라
 * · 충돌: world(공간 해시 AABB) — 건물 벽·로비·지하 계단·천장
 */
import * as THREE from '../vendor/three.js';

/** v4 — 도시 경계 ±65m (3D 자유 비행·도보 공통) */
export const CITY_HALF = 65;
export const CITY_BOUNDS = { minX: -CITY_HALF, maxX: CITY_HALF, minZ: -CITY_HALF, maxZ: CITY_HALF };
/** v4 — 3D 자유 비행 고도 범위(m) */
export const FLIGHT_LIMITS = { minY: 1.5, maxY: 48 };

const EYE = 1.66;
const HEIGHT = 1.78;
const RADIUS = 0.42;
const STEP_H = 0.45;
const WALK_SPEED = 6.4;
const FLY_SPEED = 10.5;
const GRAVITY = 22.0;
const JUMP_V = 7.8;
const BASE_FOV = 72;
const PITCH_LIMIT = 1.46;

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function damp(current, target, lambda, dt) { return current + (target - current) * (1 - Math.exp(-lambda * dt)); }
function dampAngle(cur, target, lambda, dt) {
  let d = target - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return cur + d * (1 - Math.exp(-lambda * dt));
}

/* ------------------------------------------------------------------ */
/*  손가락 패턴 (굽힘 정도 0=폄 ~ 1.5=주먹) — v2.0.0 수인 9종 대응          */
/* ------------------------------------------------------------------ */
const PATTERNS = {
  relaxed:     { curls: [0.55, 0.62, 0.68, 0.74], thumb: 0.35, spread: 0.25 },
  open:        { curls: [0.04, 0.04, 0.05, 0.06], thumb: 0.05, spread: 1.0 },
  fist:        { curls: [1.42, 1.45, 1.45, 1.42], thumb: 1.05, spread: 0.1 },
  point:       { curls: [0.04, 1.45, 1.45, 1.45], thumb: 1.0, spread: 0.15 },
  three:       { curls: [0.04, 0.04, 1.45, 1.45], thumb: 0.05, spread: 0.45 },
  twist:       { curls: [1.30, 0.55, 1.35, 1.40], thumb: 0.55, spread: 0.05 },
  flick:       { curls: [0.04, 0.70, 1.25, 1.35], thumb: 0.38, spread: 0.55 },
  middle_ring: { curls: [1.45, 0.04, 0.04, 1.45], thumb: 1.0, spread: 0.15 },
  two:         { curls: [0.04, 0.04, 1.45, 1.45], thumb: 1.0, spread: 0.12 }
};

/* 포즈: 각 손의 카메라 로컬 위치(pos)와 회전(rot, YXZ 순서), 손가락 패턴
 * v2.0.0 — 9개 수인에 맞춘 1인칭 3D 손 포즈 */
const POSE_TABLE = {
  idle: {
    L: { pos: [-0.32, -0.32, -0.50], rot: [-0.08, -0.30, -0.18], pattern: 'relaxed' },
    R: { pos: [0.32, -0.32, -0.50], rot: [-0.08, 0.30, 0.18], pattern: 'relaxed' }
  },
  /* 고죠 ① 무하한 — 양손 다 쫙 펴서 카메라에 비추기 */
  both_open_front: {
    L: { pos: [-0.215, -0.10, -0.54], rot: [1.16, -0.06, 0.02], pattern: 'open' },
    R: { pos: [0.215, -0.10, -0.54], rot: [1.16, 0.06, -0.02], pattern: 'open' }
  },
  /* 고죠 ② 창 — 손바닥을 폈다가 주먹으로 접기 */
  open_to_fist: {
    L: null,
    R: { pos: [0.24, -0.15, -0.50], rot: [0.98, 0.08, 0.02], pattern: 'fist' }
  },
  /* 고죠 ③ 혁 — 검지 일자로 들었다가 삿대질 찌르기 */
  point_thrust: {
    L: null,
    R: { pos: [0.20, -0.12, -0.50], rot: [1.05, 0.05, 0.0], pattern: 'point' }
  },
  /* 고죠 ④ 허식 자 — 딱밤 치기 */
  flick: {
    L: null,
    R: { pos: [0.19, -0.11, -0.48], rot: [1.08, 0.10, 0.05], pattern: 'flick' }
  },
  /* 고죠 ⑤ 무량공처 — 엄지·중지 꼬기 */
  twist: {
    L: null,
    R: { pos: [0.20, -0.12, -0.48], rot: [1.05, 0.12, 0.10], pattern: 'twist' }
  },
  /* 스쿠나 ⑥ 해 — 검지로 허공 긋기 */
  stroke: {
    L: null,
    R: { pos: [0.22, -0.13, -0.52], rot: [1.02, 0.25, 0.55], pattern: 'point' }
  },
  /* 스쿠나 ⑦ 팔 — 주먹 → 4~5손가락 활짝 펼침 */
  fist_open: {
    L: null,
    R: { pos: [0.23, -0.13, -0.54], rot: [1.12, 0.08, 0.02], pattern: 'open' }
  },
  /* (v3 호환 별칭) 손바닥 가리키기 */
  palm_point: {
    L: null,
    R: { pos: [0.23, -0.13, -0.54], rot: [1.12, 0.08, 0.02], pattern: 'open' }
  },
  /* 스쿠나 ⑧ 공간참 — 검지+중지 브이(V) 만들고 긋기 (v4.1 · 3D 손 포즈는 2지 유지) */
  two_swipe: {
    L: null,
    R: { pos: [0.22, -0.12, -0.52], rot: [1.04, 0.16, 0.4], pattern: 'two' }
  },
  /* 스쿠나 ⑨ 개 — 양손 활시위 당기기 (앞손 주먹 고정 + 뒷손 당김) */
  bow_draw: {
    L: { pos: [-0.15, -0.12, -0.62], rot: [1.05, -0.10, 0.04], pattern: 'three' },
    R: { pos: [0.26, -0.14, -0.34], rot: [0.72, 0.45, 0.50], pattern: 'three' }
  },
  /* 스쿠나 ⑩ 복마어주자 — A-프레임 삼각형 텐트 (중지·약지로 꼭짓점) */
  a_frame: {
    L: { pos: [-0.11, -0.17, -0.45], rot: [1.42, -1.30, 0.0], pattern: 'middle_ring' },
    R: { pos: [0.11, -0.17, -0.45], rot: [1.42, 1.30, 0.0], pattern: 'middle_ring' }
  },
  /* (v3 호환 별칭) */
  pray_middle_ring: {
    L: { pos: [-0.062, -0.15, -0.45], rot: [1.42, -1.38, 0.0], pattern: 'middle_ring' },
    R: { pos: [0.062, -0.15, -0.45], rot: [1.42, 1.38, 0.0], pattern: 'middle_ring' }
  },
  /* 공용 */
  open: {
    L: null,
    R: { pos: [0.25, -0.14, -0.56], rot: [1.15, 0.10, 0.02], pattern: 'open' }
  },
  fist: {
    L: null,
    R: { pos: [0.24, -0.15, -0.50], rot: [0.98, 0.08, 0.02], pattern: 'fist' }
  },
  pray: {
    L: { pos: [-0.062, -0.15, -0.45], rot: [1.42, -1.38, 0.0], pattern: 'open' },
    R: { pos: [0.062, -0.15, -0.45], rot: [1.42, 1.38, 0.0], pattern: 'open' }
  }
};

/** 피부·옷감 미세 요철용 절차적 범프 텍스처 */
function makeNoiseBumpTexture(size, strength, seed) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  let s = seed || 1;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s & 0xffff) / 0xffff; };
  for (let i = 0; i < d.length; i += 4) {
    const n = 128 + (rnd() - 0.5) * strength * 255;
    d[i] = d[i + 1] = d[i + 2] = clamp(n, 0, 255);
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // 주름/결 줄무늬
  ctx.globalAlpha = 0.25;
  for (let i = 0; i < 26; i++) {
    ctx.strokeStyle = rnd() > 0.5 ? '#ffffff' : '#000000';
    ctx.lineWidth = 0.6 + rnd() * 1.4;
    ctx.beginPath();
    const y = rnd() * size;
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(size * 0.3, y + (rnd() - 0.5) * 18, size * 0.7, y + (rnd() - 0.5) * 18, size, y + (rnd() - 0.5) * 10);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function makeGlowTexture() {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 2, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ------------------------------------------------------------------ */
/*  Player                                                              */
/* ------------------------------------------------------------------ */
export class Player {
  constructor(camera, world, settings, canvas, rendererEngine) {
    this.camera = camera;
    this.world = world;
    this.settings = settings;
    this.canvas = canvas;
    this.rendererEngine = rendererEngine;

    this.pos = new THREE.Vector3(0, 0, 8);
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.onGround = true;
    this.flying = false;
    this.enabled = false;

    // 입력 상태
    this.keys = new Set();
    this.joy = { active: false, id: null, ox: 0, oy: 0, x: 0, y: 0 };
    this.lookTouch = { active: false, id: null, lx: 0, ly: 0 };
    this.joystickRadius = 64;
    this.verticalInput = 0; // -1 아래, +1 위 (비행)
    this.jumpQueued = false;
    this.sprint = false;

    // 카메라 효과
    this.trauma = 0;
    this.fovKick = 0;
    this.fovKickTarget = 0;
    this.fovKickHold = 0;
    this.time = 0;
    this.bobPhase = 0;
    this.bobAmt = 0;
    this.landDip = 0;

    // 콜백 (main에서 UI 연결)
    this.onJoystick = null;
    this.onFlyChange = null;

    // 3D 양손
    this.handRig = new THREE.Group();
    this.handRig.name = 'hands';
    camera.add(this.handRig);
    this.glowTex = makeGlowTexture();
    this._buildHands();

    // 포즈 상태
    this.poseName = 'idle';
    this.poseTime = 0;
    this.poseHold = 0;
    this.poseWeight = 0;
    this.auraColor = new THREE.Color(0x4cc9ff);
    this.auraIntensity = 0;
    this.auraPulse = 0;

    this._bindEvents();
  }

  /* ================================================================ */
  /*  3D 양손 모델                                                     */
  /* ================================================================ */
  _buildHands() {
    // 피부·옷감 절차적 범프 텍스처 (관절·주름 디테일)
    this.skinBump = makeNoiseBumpTexture(128, 0.32, 7719);
    this.clothBump = makeNoiseBumpTexture(128, 0.55, 31415);
    this.clothBump.repeat.set(3, 8);
    this.skinBump.repeat.set(2, 2);
    this.handMats = {
      skin: new THREE.MeshStandardMaterial({ color: 0xf3d3c1, roughness: 0.58, metalness: 0.02, emissive: 0x000000, bumpMap: this.skinBump, bumpScale: 0.6 }),
      sleeve: new THREE.MeshStandardMaterial({ color: 0x0d1424, roughness: 0.82, metalness: 0.02, bumpMap: this.clothBump, bumpScale: 1.2 }),
      cuff: new THREE.MeshStandardMaterial({ color: 0x4cc9ff, roughness: 0.45, metalness: 0.18, emissive: 0x000000, bumpMap: this.clothBump, bumpScale: 0.8 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.7, metalness: 0.05 }),
      nail: new THREE.MeshStandardMaterial({ color: 0xdfe9f5, roughness: 0.28, metalness: 0.05 })
    };
    this.handGeos = {
      palm: new THREE.BoxGeometry(0.094, 0.030, 0.102),
      palmBack: new THREE.SphereGeometry(0.047, 10, 8),
      finger: new THREE.CapsuleGeometry(0.0165, 0.062, 3, 8),
      thumb: new THREE.CapsuleGeometry(0.0185, 0.05, 3, 8),
      forearm: new THREE.CapsuleGeometry(0.052, 0.34, 4, 10),
      cuff: new THREE.CylinderGeometry(0.057, 0.06, 0.055, 12),
      tattoo: new THREE.TorusGeometry(0.054, 0.009, 5, 14),
      knuckle: new THREE.SphereGeometry(0.0185, 8, 6),
      joint: new THREE.SphereGeometry(0.0165, 8, 6),
      nail: new THREE.BoxGeometry(0.019, 0.004, 0.03),
      wrist: new THREE.SphereGeometry(0.045, 10, 8)
    };
    this.handGeos.finger.rotateX(Math.PI / 2);
    this.handGeos.thumb.rotateX(Math.PI / 2);
    this.handGeos.forearm.rotateX(Math.PI / 2);
    this.handGeos.tattoo.rotateX(Math.PI / 2);

    this.hands = {
      L: this._createHand(true),
      R: this._createHand(false)
    };
    for (const side of ['L', 'R']) this.handRig.add(this.hands[side].root);

    // 주력 라이트 (카메라 근처) — 화질 medium 이상에서만
    if (this.rendererEngine.quality.maxLights >= 1) {
      this.auraLight = new THREE.PointLight(0x4cc9ff, 0, 9, 2);
      this.auraLight.position.set(0, -0.1, -0.55);
      this.camera.add(this.auraLight);
    } else {
      this.auraLight = null;
    }
  }

  _createHand(isLeft) {
    const side = isLeft ? 1 : -1; // 왼손은 오른손의 거울
    const mats = this.handMats;
    const geos = this.handGeos;
    const root = new THREE.Group();     // 손목 기준
    root.rotation.order = 'YXZ';

    // 손등/손바닥 (둥근 손바닥 볼륨 + 손목 관절)
    const palm = new THREE.Mesh(geos.palm, mats.skin);
    palm.position.set(0, 0, -0.055);
    palm.castShadow = false;
    root.add(palm);
    const palmBack = new THREE.Mesh(geos.palmBack, mats.skin);
    palmBack.position.set(0, 0.006, -0.052);
    palmBack.scale.set(1.0, 0.42, 1.08);
    root.add(palmBack);
    const wristBall = new THREE.Mesh(geos.wrist, mats.skin);
    wristBall.position.set(0, 0.004, 0.004);
    wristBall.scale.set(1.0, 0.86, 0.8);
    root.add(wristBall);

    // 손가락 4개 (pivot 그룹, -z 방향으로 뻗음) — 손가락뿌리 관절·중간 관절·손톱 추가
    const fingerX = [-0.033, -0.011, 0.011, 0.033]; // [검지, 중지, 약지, 새끼] (오른손 기준, 엄지=-x 쪽)
    const fingers = [];
    for (let i = 0; i < 4; i++) {
      const pivot = new THREE.Group();
      pivot.position.set(fingerX[i] * side, 0.004, -0.104);
      const len = i === 3 ? 0.072 : (i === 0 ? 0.086 : 0.096);
      // 손가락뿌리 관절 (주먹 손등 너클)
      const knuckle = new THREE.Mesh(geos.knuckle, mats.skin);
      knuckle.position.set(0, 0.006, -0.002);
      pivot.add(knuckle);
      // 근위절골 (첫 마디)
      const seg1 = new THREE.Mesh(geos.finger, mats.skin);
      seg1.scale.set(1, 1, (len * 0.54) / 0.094);
      seg1.position.set(0, 0, -len * 0.27 - 0.006);
      pivot.add(seg1);
      // 중간 관절
      const joint = new THREE.Mesh(geos.joint, mats.skin);
      joint.position.set(0, 0.001, -len * 0.54);
      pivot.add(joint);
      // 원위절골 (끝 마디)
      const seg2 = new THREE.Mesh(geos.finger, mats.skin);
      seg2.scale.set(0.94, 0.94, (len * 0.54) / 0.094);
      seg2.position.set(0, 0, -len * 0.80 - 0.004);
      pivot.add(seg2);
      // 손톱 (손등 쪽)
      const nail = new THREE.Mesh(geos.nail, mats.nail);
      nail.position.set(0, 0.0125, -len * 0.88);
      nail.rotation.x = 0.12;
      pivot.add(nail);
      root.add(pivot);
      fingers.push({ pivot, baseX: fingerX[i] * side, spreadAngle: (i - 1.5) * 0.12 * side });
    }

    // 엄지 (뿌리 관절 + 두 마디 + 손톱)
    const thumbPivot = new THREE.Group();
    thumbPivot.position.set(0.048 * side, -0.006, -0.03);
    thumbPivot.rotation.set(-0.35, 0.78 * side, 0.45 * side);
    const thumbBase = new THREE.Mesh(geos.knuckle, mats.skin);
    thumbBase.position.set(0, 0, -0.004);
    thumbPivot.add(thumbBase);
    const thumbSeg = new THREE.Mesh(geos.thumb, mats.skin);
    thumbSeg.position.set(0, 0, -0.045);
    thumbPivot.add(thumbSeg);
    const thumbNail = new THREE.Mesh(geos.nail, mats.nail);
    thumbNail.position.set(0, 0.0145, -0.072);
    thumbNail.scale.set(1.12, 1, 1.05);
    thumbPivot.add(thumbNail);
    root.add(thumbPivot);

    // 팔뚝 (소매) — 손목에서 카메라 쪽(+z)으로
    const forearm = new THREE.Mesh(geos.forearm, mats.sleeve);
    forearm.position.set(0, 0.01, 0.215);
    forearm.scale.set(1.02, 1.02, 1.0);
    root.add(forearm);

    // 소매 끝 커프스 (포인트 컬러)
    const cuff = new THREE.Mesh(geos.cuff, mats.cuff);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, 0.008, 0.028);
    root.add(cuff);

    // 주력 오라 글로우 (스프라이트)
    const glowMat = new THREE.SpriteMaterial({
      map: this.glowTex, color: 0x4cc9ff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true
    });
    const glow = new THREE.Sprite(glowMat);
    glow.position.set(0, 0, -0.08);
    glow.scale.setScalar(0.38);
    root.add(glow);

    // 스쿠나 주술 문신 밴드 (손목·팔뚝 5겹) + 손등 라인 문신 (v3 강화)
    const tattoos = [];
    for (let i = 0; i < 5; i++) {
      const band = new THREE.Mesh(geos.tattoo, mats.dark);
      band.position.set(0, 0.01, 0.052 + i * 0.048);
      band.visible = false;
      root.add(band);
      tattoos.push(band);
    }
    const handTattooGeo = new THREE.BoxGeometry(0.011, 0.003, 0.086);
    const handTattoos = [];
    for (const hx of [-0.026, -0.006, 0.014]) {
      const line = new THREE.Mesh(handTattooGeo, mats.dark);
      line.position.set(hx * side, 0.0235, -0.045);
      line.rotation.y = hx * 3.2 * side;
      line.visible = false;
      root.add(line);
      handTattoos.push(line);
    }

    // 고죠 검은 고전 교복 소매의 흰 소매 끝 트림 (v3)
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xf2f6fb, roughness: 0.6, metalness: 0.02, emissive: 0x9fd8ff, emissiveIntensity: 0.35 });
    const sleeveTrim = new THREE.Mesh(new THREE.TorusGeometry(0.057, 0.009, 6, 20), trimMat);
    sleeveTrim.rotation.x = Math.PI / 2;
    sleeveTrim.position.set(0, 0.008, 0.062);
    sleeveTrim.visible = false;
    root.add(sleeveTrim);

    return {
      root, isLeft, side, palm, fingers, thumbPivot, thumbSeg, forearm, cuff, glow, glowMat, tattoos, handTattoos, sleeveTrim,
      cur: {
        pos: new THREE.Vector3(...(isLeft ? POSE_TABLE.idle.L.pos : POSE_TABLE.idle.R.pos)),
        rot: new THREE.Euler(...(isLeft ? POSE_TABLE.idle.L.rot : POSE_TABLE.idle.R.rot), 'YXZ'),
        curls: [0.55, 0.62, 0.68, 0.74],
        thumb: 0.35,
        spread: 0.25
      }
    };
  }

  /** 캐릭터 색상 적용 */
  setCharacter(character) {
    const arm = character.arm;
    this.handMats.sleeve.color.setHex(arm.sleeve);
    this.handMats.cuff.color.setHex(arm.cuff);
    this.handMats.skin.color.setHex(arm.skin);
    this.handMats.dark.color.setHex(arm.tattoo ?? 0x141414);
    this.handMats.nail.color.setHex(arm.nail ?? 0xdfe9f5);
    for (const side of ['L', 'R']) {
      const h = this.hands[side];
      const isSukuna = character.id === 'sukuna';
      const isGojo = character.id === 'gojo';
      h.tattoos.forEach((b) => { b.visible = isSukuna; });
      h.handTattoos.forEach((b) => { b.visible = isSukuna; });
      // 고죠: 검은 고전 교복 소매 + 흰 트림 / 스쿠나: 넓은 기모노 소매
      h.sleeveTrim.visible = isGojo;
      h.forearm.scale.set(isSukuna ? 1.12 : 1.02, isSukuna ? 1.12 : 1.02, isSukuna ? 0.94 : 1.0);
      h.glowMat.color.setHex(character.aura.color);
      h.cur.curls = [...PATTERNS.relaxed.curls];
    }
    this.auraColor.setHex(character.aura.color);
    if (this.auraLight) this.auraLight.color.setHex(character.aura.color);
  }

  /* ================================================================ */
  /*  입력                                                             */
  /* ================================================================ */
  _bindEvents() {
    this._onKeyDown = (e) => {
      if (!this.enabled) {
        if (e.code === 'KeyF' || e.code === 'Space') e.preventDefault();
        return;
      }
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      this.keys.add(e.code);
      if (e.code === 'KeyF') { this.toggleFly(); e.preventDefault(); }
      if (e.code === 'Space') { this.requestJump(); e.preventDefault(); }
    };
    this._onKeyUp = (e) => { this.keys.delete(e.code); };
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);

    // ---- 마우스 (PC): 클릭으로 PointerLock ----
    this._onMouseDown = (e) => {
      if (!this.enabled || e.pointerType === 'touch') return;
      if (document.pointerLockElement !== this.canvas) {
        try {
          const p = this.canvas.requestPointerLock && this.canvas.requestPointerLock();
          if (p && p.catch) p.catch(() => {});
        } catch (err) { /* noop */ }
      }
    };
    this._onMouseMove = (e) => {
      if (!this.enabled) return;
      if (document.pointerLockElement !== this.canvas) return;
      const s = 0.0022 * this.settings.sensitivity;
      this.yaw -= (e.movementX || 0) * s;
      this.pitch = clamp(this.pitch - (e.movementY || 0) * s, -PITCH_LIMIT, PITCH_LIMIT);
    };
    this.canvas.addEventListener('pointerdown', this._onMouseDown);
    window.addEventListener('mousemove', this._onMouseMove);

    // ---- 터치 (iPad): 왼쪽 = 가상 조이스틱, 나머지 = 시야 드래그 ----
    this._onTouchStart = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      const W = window.innerWidth;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (!this.joy.active && t.clientX < W * 0.42) {
          this.joy.active = true; this.joy.id = t.identifier;
          this.joy.ox = t.clientX; this.joy.oy = t.clientY;
          this.joy.x = 0; this.joy.y = 0;
          this._emitJoystick();
        } else if (!this.lookTouch.active) {
          this.lookTouch.active = true; this.lookTouch.id = t.identifier;
          this.lookTouch.lx = t.clientX; this.lookTouch.ly = t.clientY;
        }
      }
    };
    this._onTouchMove = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (this.joy.active && t.identifier === this.joy.id) {
          const R = this.joystickRadius;
          let dx = t.clientX - this.joy.ox;
          let dy = t.clientY - this.joy.oy;
          const len = Math.hypot(dx, dy);
          if (len > R) { dx = dx / len * R; dy = dy / len * R; }
          this.joy.x = dx / R;
          this.joy.y = dy / R;
          this._emitJoystick();
        } else if (this.lookTouch.active && t.identifier === this.lookTouch.id) {
          const dx = t.clientX - this.lookTouch.lx;
          const dy = t.clientY - this.lookTouch.ly;
          this.lookTouch.lx = t.clientX; this.lookTouch.ly = t.clientY;
          const s = 0.0034 * this.settings.sensitivity;
          this.yaw -= dx * s;
          this.pitch = clamp(this.pitch - dy * s, -PITCH_LIMIT, PITCH_LIMIT);
        }
      }
    };
    const endTouch = (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (this.joy.active && t.identifier === this.joy.id) {
          this.joy.active = false; this.joy.id = null; this.joy.x = 0; this.joy.y = 0;
          this._emitJoystick();
        }
        if (this.lookTouch.active && t.identifier === this.lookTouch.id) {
          this.lookTouch.active = false; this.lookTouch.id = null;
        }
      }
    };
    this._onTouchEnd = endTouch;
    this._onTouchCancel = endTouch;
    this.canvas.addEventListener('touchstart', this._onTouchStart, { passive: false });
    this.canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
    this.canvas.addEventListener('touchend', this._onTouchEnd, { passive: false });
    this.canvas.addEventListener('touchcancel', this._onTouchCancel, { passive: false });
  }

  _emitJoystick() {
    if (this.onJoystick) this.onJoystick(this.joy.active, this.joy.x, this.joy.y, this.joy.ox, this.joy.oy);
  }

  /* ================================================================ */
  /*  공개 제어 API                                                    */
  /* ================================================================ */
  setControlEnabled(v) {
    this.enabled = !!v;
    if (!v) {
      this.keys.clear();
      this.joy.active = false; this.joy.x = 0; this.joy.y = 0;
      this.lookTouch.active = false;
      this.jumpQueued = false;
      this.verticalInput = 0;
      if (document.pointerLockElement === this.canvas && document.exitPointerLock) document.exitPointerLock();
    }
  }

  toggleFly() {
    this.flying = !this.flying;
    if (this.flying) {
      this.onGround = false;
      this.vy = 0.6;
      if (this.pos.y < FLIGHT_LIMITS.minY) this.pos.y = FLIGHT_LIMITS.minY;
    }
    if (this.onFlyChange) this.onFlyChange(this.flying);
    return this.flying;
  }

  setVertical(v) { this.verticalInput = v; }
  requestJump() { this.jumpQueued = true; }

  teleport(x, z, yaw = 0, y = 0) {
    this.pos.set(x, y, z);
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.yaw = yaw;
    this.pitch = 0;
    this.onGround = true;
    this.flying = false;
    if (this.onFlyChange) this.onFlyChange(false);
  }

  getPosition() { return this.pos; }
  getEyeY() { return this.pos.y + EYE; }

  /** 조준점: 카메라 위치와 정규화된 시선 방향 */
  getAim(outOrigin = new THREE.Vector3(), outDir = new THREE.Vector3()) {
    outOrigin.set(this.pos.x, this.pos.y + EYE, this.pos.z);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    // 카메라 forward = Ry(yaw) * Rx(pitch) * (0,0,-1)
    outDir.set(-sy * cp, sp, -cy * cp);
    return { origin: outOrigin, dir: outDir };
  }

  addShake(amount) {
    this.trauma = Math.min(1.6, this.trauma + amount);
  }

  /** 주령 공격 등 외부 충격: 밀려남 + 화면 흔들림 */
  applyImpulse(dx, dz, power = 10) {
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    this.vx += ux * power;
    this.vz += uz * power;
    if (!this.flying) {
      this.vy = Math.max(this.vy, 3.2);
      this.onGround = false;
    }
    this.addShake(Math.min(0.65, 0.14 + power * 0.035));
    this.landDip = Math.max(this.landDip, 0.08);
  }

  kickFov(delta, hold = 0.25) {
    this.fovKickTarget = delta;
    this.fovKickHold = hold;
  }

  /** 수인 포즈 발동 + 오라 */
  playCastPose(poseName, colorHex, holdTime = 1.0) {
    this.poseName = poseName && POSE_TABLE[poseName] ? poseName : 'open';
    this.poseTime = 0;
    this.poseHold = holdTime;
    if (colorHex !== undefined && colorHex !== null) this.auraColor.setHex(colorHex);
    this.auraIntensity = 1;
    this.auraPulse = 1;
  }

  /* ================================================================ */
  /*  업데이트                                                         */
  /* ================================================================ */
  update(dt, simulate = true) {
    this.time += dt;
    if (simulate && this.enabled) {
      this._updateMovement(dt);
    } else if (simulate) {
      // 조작 불가 상태에서도 중력은 적용해 멈춰 서게 함
      this._applyGravityOnly(dt);
    }
    this._updateCameraTransform(dt);
    this._updateHands(dt);
  }

  _readMoveInput() {
    let strafe = 0, forward = 0;
    const k = this.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) forward += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) forward -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) strafe += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) strafe -= 1;
    this.sprint = k.has('ShiftLeft') || k.has('ShiftRight');
    // 조이스틱 (위로 밀면 y<0)
    if (this.joy.active) {
      strafe += this.joy.x;
      forward += -this.joy.y;
    }
    const mag = Math.hypot(strafe, forward);
    if (mag > 1) { strafe /= mag; forward /= mag; }
    return { strafe, forward, mag: Math.min(1, mag) };
  }

  _updateMovement(dt) {
    const move = this._readMoveInput();
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    // 수평 전방/우측 벡터 (yaw 기준)
    const fx = -sy, fz = -cy;
    const rx = cy, rz = -sy;

    if (this.flying) {
      // 카메라 시선(피치 포함) 방향으로 비행
      const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
      const cfx = -sy * cp, cfy = sp, cfz = -cy * cp;
      let dx = cfx * move.forward + rx * move.strafe;
      let dy = cfy * move.forward + this.verticalInput;
      let dz = cfz * move.forward + rz * move.strafe;
      const len = Math.hypot(dx, dy, dz);
      if (len > 1) { dx /= len; dy /= len; dz /= len; }
      const sp2 = FLY_SPEED;
      const k = 1 - Math.exp(-7 * dt);
      this.vx += (dx * sp2 - this.vx) * k;
      this.vy += (dy * sp2 - this.vy) * k;
      this.vz += (dz * sp2 - this.vz) * k;
      if (move.mag < 0.01 && Math.abs(this.verticalInput) < 0.01) {
        // 미세 감쇠 (호버링)
        const damp2 = Math.exp(-3.5 * dt);
        this.vx *= damp2; this.vz *= damp2; this.vy *= damp2;
      }
    } else {
      const speed = WALK_SPEED * (this.sprint ? 1.55 : 1);
      const wishX = fx * move.forward + rx * move.strafe;
      const wishZ = fz * move.forward + rz * move.strafe;
      const accel = this.onGround ? 14 : 5;
      const k = 1 - Math.exp(-accel * dt);
      this.vx += (wishX * speed - this.vx) * k;
      this.vz += (wishZ * speed - this.vz) * k;

      if (this.jumpQueued && this.onGround) {
        this.vy = JUMP_V;
        this.onGround = false;
      }
      this.vy -= GRAVITY * dt;
      if (this.vy < -42) this.vy = -42;
    }
    this.jumpQueued = false;

    // ---- 수평 이동 + 충돌 ----
    this.pos.x += this.vx * dt;
    this.pos.z += this.vz * dt;
    this.pos.x = clamp(this.pos.x, -CITY_HALF, CITY_HALF);
    this.pos.z = clamp(this.pos.z, -CITY_HALF, CITY_HALF);
    this.world.resolveHorizontal(this.pos, RADIUS, HEIGHT, STEP_H);

    // ---- 수직 이동 ----
    const prevY = this.pos.y;
    this.pos.y += this.vy * dt;

    // v4 — 3D 자유 비행 고도 범위 (1.5m ~ 48m)
    if (this.flying) {
      if (this.pos.y < FLIGHT_LIMITS.minY) { this.pos.y = FLIGHT_LIMITS.minY; if (this.vy < 0) this.vy = 0; }
      if (this.pos.y > FLIGHT_LIMITS.maxY) { this.pos.y = FLIGHT_LIMITS.maxY; if (this.vy > 0) this.vy = 0; }
    }

    // 위로 이동 시 천장 충돌
    if (this.vy > 0) {
      const ceil = this.world.ceilingAt(this.pos.x, this.pos.z, RADIUS * 0.8, prevY + HEIGHT - 0.01, this.pos.y + HEIGHT);
      if (ceil !== null) {
        this.pos.y = ceil - HEIGHT;
        this.vy = 0;
      }
    }

    const support = this.world.probeFloor(this.pos.x, this.pos.z, prevY, STEP_H, RADIUS);

    if (this.flying) {
      if (this.vy < 0 && this.pos.y <= support + 0.001) {
        this.pos.y = support;
        this.vy = 0;
      }
      this.onGround = false;
    } else if (this.pos.y <= support + 0.001) {
      if (this.vy <= 0) {
        if (!this.onGround && this.vy < -6) {
          this.landDip = Math.min(0.22, -this.vy * 0.014);
          this.addShake(Math.min(0.35, -this.vy * 0.02));
        }
        this.pos.y = support;
        this.vy = 0;
        this.onGround = true;
      }
    } else if (this.onGround && this.vy <= 0) {
      // 계단 내려가기(작은 단차)는 붙어 내려가고, 큰 낙차는 떨어짐
      if (this.pos.y - support <= 0.56) {
        this.pos.y = support;
        this.vy = 0;
      } else {
        this.onGround = false;
      }
    } else {
      this.onGround = false;
    }

    // 머리 보빙
    const hSpeed = Math.hypot(this.vx, this.vz);
    const targetBob = (this.onGround && !this.flying) ? Math.min(1, hSpeed / WALK_SPEED) : 0;
    this.bobAmt = damp(this.bobAmt, targetBob, 8, dt);
    if (this.bobAmt > 0.01) this.bobPhase += dt * (6.5 + hSpeed * 0.9);
  }

  _applyGravityOnly(dt) {
    if (this.flying) return;
    this.vx *= Math.exp(-10 * dt); this.vz *= Math.exp(-10 * dt);
    this.pos.x += this.vx * dt; this.pos.z += this.vz * dt;
    this.pos.x = clamp(this.pos.x, -CITY_HALF, CITY_HALF);
    this.pos.z = clamp(this.pos.z, -CITY_HALF, CITY_HALF);
    const prevY = this.pos.y;
    this.vy -= GRAVITY * dt;
    this.pos.y += this.vy * dt;
    const support = this.world.probeFloor(this.pos.x, this.pos.z, prevY, STEP_H, RADIUS);
    if (this.pos.y <= support + 0.001 && this.vy <= 0) {
      this.pos.y = support; this.vy = 0; this.onGround = true;
    }
  }

  _updateCameraTransform(dt) {
    // ---- 외상(trauma) 기반 흔들림 ----
    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    const sh = this.trauma * this.trauma;
    const t = this.time;
    const shakeX = Math.sin(t * 47.0) * 0.055 * sh;
    const shakeY = Math.sin(t * 53.0 + 1.3) * 0.055 * sh;
    const shakeZ = Math.sin(t * 39.0 + 2.1) * 0.035 * sh;
    const rotP = Math.sin(t * 43.0 + 0.7) * 0.028 * sh;
    const rotY = Math.sin(t * 37.0 + 2.9) * 0.028 * sh;
    const rotR = Math.sin(t * 51.0 + 4.2) * 0.05 * sh;

    // ---- FOV 킥 ----
    if (this.fovKickHold > 0) {
      this.fovKickHold -= dt;
    } else {
      this.fovKickTarget = damp(this.fovKickTarget, 0, 5.5, dt);
    }
    this.fovKick = damp(this.fovKick, this.fovKickTarget, 12, dt);

    // ---- 착지 딥 / 보빙 ----
    this.landDip = damp(this.landDip, 0, 9, dt);
    const bobY = Math.sin(this.bobPhase * 2) * 0.032 * this.bobAmt;
    const bobX = Math.cos(this.bobPhase) * 0.018 * this.bobAmt;

    const eyeY = this.pos.y + EYE + bobY - this.landDip;
    this.camera.position.set(this.pos.x + bobX * 0.4 + shakeX * 0.4, eyeY + shakeY * 0.4, this.pos.z + shakeZ * 0.4);
    this.camera.rotation.set(this.pitch + rotP, this.yaw + rotY, rotR);

    const fov = BASE_FOV + this.fovKick;
    if (Math.abs(this.camera.fov - fov) > 0.02) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  _updateHands(dt) {
    // ---- 포즈 타이밍 ----
    this.poseTime += dt;
    let targetWeight = 0;
    if (this.poseHold > 0) {
      if (this.poseTime < this.poseHold) {
        const inW = clamp(this.poseTime / 0.1, 0, 1);
        const outW = clamp((this.poseHold - this.poseTime) / 0.25, 0, 1);
        targetWeight = Math.min(inW, outW);
      } else {
        this.poseHold = 0;
      }
    }
    this.poseWeight = damp(this.poseWeight, targetWeight, 18, dt);

    // ---- 오라 ----
    this.auraIntensity = Math.max(0, this.auraIntensity - dt * (this.poseHold > 0 ? 0.35 : 1.6));
    this.auraPulse = 0.75 + Math.sin(this.time * 9.0) * 0.25;
    const aura = this.auraIntensity * this.auraPulse;

    const pose = POSE_TABLE[this.poseName] || POSE_TABLE.idle;
    const idle = POSE_TABLE.idle;
    const sway = Math.sin(this.time * 1.6) * 0.006;
    const bobHand = -Math.abs(Math.sin(this.bobPhase)) * 0.02 * this.bobAmt;

    for (const sideKey of ['L', 'R']) {
      const h = this.hands[sideKey];
      const idleDef = idle[sideKey];
      const poseDef = pose[sideKey] || idleDef;
      const w = this.poseWeight;

      // 목표 위치/회전 (idle ↔ pose 블렌드)
      const tx = idleDef.pos[0] + (poseDef.pos[0] - idleDef.pos[0]) * w + sway * (h.isLeft ? -1 : 1) * (1 - w);
      const ty = idleDef.pos[1] + (poseDef.pos[1] - idleDef.pos[1]) * w + bobHand * (1 - w) + sway * 0.5;
      const tz = idleDef.pos[2] + (poseDef.pos[2] - idleDef.pos[2]) * w;
      const rx = idleDef.rot[0] + (poseDef.rot[0] - idleDef.rot[0]) * w;
      const ry = idleDef.rot[1] + (poseDef.rot[1] - idleDef.rot[1]) * w;
      const rz = idleDef.rot[2] + (poseDef.rot[2] - idleDef.rot[2]) * w;

      const lam = 16;
      h.cur.pos.x = damp(h.cur.pos.x, tx, lam, dt);
      h.cur.pos.y = damp(h.cur.pos.y, ty, lam, dt);
      h.cur.pos.z = damp(h.cur.pos.z, tz, lam, dt);
      h.cur.rot.x = dampAngle(h.cur.rot.x, rx, lam, dt);
      h.cur.rot.y = dampAngle(h.cur.rot.y, ry, lam, dt);
      h.cur.rot.z = dampAngle(h.cur.rot.z, rz, lam, dt);
      h.root.position.copy(h.cur.pos);
      h.root.rotation.copy(h.cur.rot);

      // 손가락 패턴 블렌드
      const patIdle = PATTERNS[idleDef.pattern] || PATTERNS.relaxed;
      const patPose = PATTERNS[poseDef.pattern] || PATTERNS.relaxed;
      for (let i = 0; i < 4; i++) {
        const targetCurl = patIdle.curls[i] + (patPose.curls[i] - patIdle.curls[i]) * w;
        h.cur.curls[i] = damp(h.cur.curls[i], targetCurl, 18, dt);
        const f = h.fingers[i];
        f.pivot.rotation.x = -h.cur.curls[i];             // 아래(손바닥 쪽)로 굽힘
        f.pivot.rotation.y = f.spreadAngle * (patIdle.spread + (patPose.spread - patIdle.spread) * w);
      }
      const targetThumb = patIdle.thumb + (patPose.thumb - patIdle.thumb) * w;
      h.cur.thumb = damp(h.cur.thumb, targetThumb, 18, dt);
      h.thumbPivot.rotation.x = -0.35 - h.cur.thumb * 0.75;

      // 오라 발광
      const glowOp = aura * 0.85;
      h.glowMat.opacity = glowOp;
      h.glow.scale.setScalar(0.34 + aura * 0.5 + Math.sin(this.time * 12 + (h.isLeft ? 1 : 0)) * 0.03 * aura);
      h.glowMat.color.copy(this.auraColor);
    }

    // 피부/커프스 발광
    const em = this.auraIntensity * 0.9;
    this.handMats.skin.emissive.copy(this.auraColor).multiplyScalar(em * 0.55);
    this.handMats.cuff.emissive.copy(this.auraColor).multiplyScalar(em * 0.9);
    if (this.auraLight) {
      this.auraLight.color.copy(this.auraColor);
      this.auraLight.intensity = aura * 9;
    }
  }
}
