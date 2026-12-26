/*
 * JUJUTSU: AWAKENING — 자유 소환 보스(주령) 시스템
 * ==============================================================================
 * · 플레이어가 바라보는 위치(지면)에 즉시 소환 / 개별 제거 / 전체 제거
 * · 데이터 주도: BOSS_TYPES 에 정의된 3종(특급 주령 · 팔척검 식신 · 고죠 환영)
 * · 다관절 3D 모델 + 이동/추적 + 고유 공격 패턴 + 피격 리액션(넉백 · 경직)
 * · v2.0.0: 충분한 피격이 누적되거나 치명타/영역전개/허식 자/개 직격을 맸으면
 *   산산조각 폭발·연기 이펙트와 함께 씬에서 완전히 소멸합니다. (재조립 없음 — 한 번 죽으면 끝)
 * · 체력바·수치 표시·점수·승패 화면은 존재하지 않습니다. (내부 수치로만 소멸 판정)
 * · v3.0.0: 주령 소환 시 마릿수(1·3·5·10)를 골라 바라보는 지점 기준 원형/부채꼴 대형으로
 *   간격을 벌려 한 번에 소환합니다. (boss.spawn(typeId, origin, dir, count)) · 최대 동시 36마리.
 *   보스 모델도 BoxGeometry 없이 Lathe/Sphere/Torus/Cone/Capsule/Tube 유기적 곡면으로 재구성했습니다.
 * · v4.0.0: 주령 가시성 보장 — 몸체 메시가 투명/소실되지 않도록 고대비 밝은 백골·진홍·보라 피부 +
 *   발광 눈/뿔/코어 + 머티리얼 side: FrontSide + visible: true + frustumCulled: false + y >= 0.
 *   소환·이동 모두 플레이어와 최소 BOSS_MIN_DIST(6.5m) 이상 유지하며, 시작 시 정면 10~20m
 *   시야 중앙에 바로 보이도록 배치합니다.
 */
import * as THREE from '../vendor/three.js';
import { createBossCombatState, applyBossHit } from './combat.js';

/** v4 — 주령이 플레이어 카메라 바로 밑·뒤로 파고들지 않도록 유지하는 최소 거리(m) */
export const BOSS_MIN_DIST = 6.5;
/** v4 — 소환 시 시야 중앙 정면 거리 범위(m) */
export const BOSS_SPAWN_RANGE = { min: 10, max: 20 };

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function rand(a, b) { return a + Math.random() * (b - a); }
function dampAngle(cur, target, lambda, dt) {
  let d = target - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return cur + d * (1 - Math.exp(-lambda * dt));
}

/* ------------------------------------------------------------------ */
/*  보스 타입 데이터                                                    */
/* ------------------------------------------------------------------ */
export const BOSS_TYPES = {
  cursed: {
    id: 'cursed',
    name: '특급 주령 · 재앙의 아귀',
    tag: '원거리 · 오염된 저주 구체',
    description: '뚱뚱한 흑자색 육체에 네 개의 팔과 뿔 달린 거대 주령. 멀리서 저주 구체를 뱉어낸다.',
    color: 0xb43cff,
    css: '#b43cff',
    radius: 2.6,
    height: 5.4,
    speed: 3.3,
    preferredRange: 13,
    meleeRange: 0,
    attackCooldown: 2.1,
    windup: 0.55,
    projectile: { speed: 21, size: 0.72, push: 8, color: 0xd23cff, spread: 0, count: 1 }
  },
  mahoraga: {
    id: 'mahoraga',
    name: '팔척검 식신 · 마하라가',
    tag: '근접 · 팔척검 강타',
    description: '머리 위의 여덟 바퀴를 돌리며 거대한 칼날 팔로 내려찍는 백색 거신. 접근하면 강력한 충격파로 밀쳐낸다.',
    color: 0x9fe8ff,
    css: '#9fe8ff',
    radius: 2.7,
    height: 7.6,
    speed: 4.2,
    preferredRange: 6,
    meleeRange: 8.5,
    attackCooldown: 2.6,
    windup: 0.75,
    projectile: null
  },
  phantom: {
    id: 'phantom',
    name: '고죠 환영 · 무한의 잔상',
    tag: '원거리 · 창(蒼)과 혁(赫)',
    description: '눈가리개를 두른 푸른 잔영. 하늘에 떠서 창(蒼)과 혁(赫)의 빛 구체를 연달아 쏘아 보낸다.',
    color: 0x4cc9ff,
    css: '#4cc9ff',
    radius: 2.1,
    height: 4.6,
    speed: 5.2,
    preferredRange: 16,
    meleeRange: 0,
    attackCooldown: 1.8,
    windup: 0.5,
    float: true,
    projectile: { speed: 27, size: 0.55, push: 9, color: 0x4cc9ff, spread: 0.22, count: 3, altColor: 0xff3b46 }
  }
};

export const BOSS_ORDER = ['cursed', 'mahoraga', 'phantom'];

/* ------------------------------------------------------------------ */
/*  모델 빌더                                                          */
/* ------------------------------------------------------------------ */
function makePartBuilder(parts) {
  return function addPart(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.visible = true;
    m.frustumCulled = false; // v4 — 카메라 컥링으로 몸체가 통째로 사라지지 않게
    parent.add(m);
    parts.push({ mesh: m, bx: x, by: y, bz: z, brx: rx, bry: ry, brz: rz, sx: 0, sy: 0, sz: 0, srx: 0, sry: 0, srz: 0 });
    return m;
  };
}

/** v4 — 주령 머티리얼 공통: 항상 앞면 렌더 + 고대비(밝은) 기본값 */
function makeBossMat(o) {
  return new THREE.MeshStandardMaterial({ side: THREE.FrontSide, ...o });
}

/* ------------------------------------------------------------------ */
/*  v3.0.0 실사풍 유기적 크리처 모델 빌더                                 */
/*   BoxGeometry 를 쓰지 않고 Lathe(회전체)·Sphere·Torus·Cone·Capsule·   */
/*   Tube(곡선 촉수/뿔) 조합 + 갈비뼈·뿔·발광 눈·촉수/날개로             */
/*   위압적인 실루엣을 만듭니다.                                          */
/* ------------------------------------------------------------------ */

/** LatheGeometry 프로필(위→아래 반지름 배열)로 유기적 몸통 생성 */
function latheBody(profile, segs = 18) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y));
  return new THREE.LatheGeometry(pts, segs);
}

/** 곡선 Tube (촉수·갈비·꼬리) */
function tubeAlong(points, radius = 0.2, radial = 6, segs = 12) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
  return new THREE.TubeGeometry(curve, segs, radius, radial, false);
}

/** 반원 아치 뿔 (Torform arc) */
function arcHorn(radius = 0.6, tube = 0.16, arc = Math.PI * 0.85) {
  return new THREE.TorusGeometry(radius, tube, 7, 14, arc);
}

function buildCursed() {
  const group = new THREE.Group();
  const parts = [];
  const add = makePartBuilder(parts);
  const M = (o) => makeBossMat(o);
  // v4 — 고대비 밝은 보라·진홍·백골 피부 (어두워서 카메라에 안 보이는 문제 수정)
  const flesh = M({ color: 0x6a2a94, roughness: 0.58, metalness: 0.1, emissive: 0x2a0a48, emissiveIntensity: 0.75 });
  const fleshLight = M({ color: 0xa842d0, roughness: 0.52, metalness: 0.08, emissive: 0x3a1060, emissiveIntensity: 0.5 });
  const crimson = M({ color: 0xc21a2c, roughness: 0.5, metalness: 0.15, emissive: 0x4a0810, emissiveIntensity: 0.7 });
  const glow = M({ color: 0xff58e0, emissive: 0xd12cff, emissiveIntensity: 2.6, roughness: 0.4 });
  const eyeGlow = M({ color: 0xffe6ff, emissive: 0xff3cf0, emissiveIntensity: 3.2, roughness: 0.3 });
  const horn = M({ color: 0xf4ecdc, roughness: 0.72, metalness: 0.08 });
  const tooth = M({ color: 0xf6efe0, roughness: 0.5 });
  const rib = M({ color: 0xe9dcc4, roughness: 0.55, metalness: 0.12 });

  const body = new THREE.Group();
  group.add(body);

  // ---- 몸통: 회전체(Lathe) 울퉁불퉁한 흑자색 육체 + 배 + 어깨 혹 ----
  add(body, latheBody([[0.35, 0.6], [1.05, 1.0], [1.42, 1.75], [1.5, 2.5], [1.32, 3.2], [0.98, 3.85], [0.52, 4.35], [0.18, 4.6]], 20), flesh, 0, 0, 0).scale.set(1.0, 1.0, 0.82);
  add(body, new THREE.SphereGeometry(1.08, 16, 12), fleshLight, 0, 1.95, 0.42).scale.set(1.15, 1.0, 0.86);
  add(body, new THREE.SphereGeometry(0.78, 14, 12), fleshLight, -1.42, 3.72, -0.05);
  add(body, new THREE.SphereGeometry(0.78, 14, 12), fleshLight, 1.42, 3.72, -0.05);
  // ---- 갈비뼈 아치 (몸통을 감싸는 뼈 고리) ----
  for (let i = 0; i < 4; i++) {
    const y = 2.15 + i * 0.42;
    const rr = 1.28 - i * 0.12;
    add(body, new THREE.TorusGeometry(rr, 0.075, 6, 18, Math.PI * 1.15), rib, 0, y, 0.12, Math.PI / 2, 0, -Math.PI * 0.075).scale.set(1, 1, 0.78);
  }
  // ---- 등 가시(뿔) + 척추 능선 ----
  for (let i = 0; i < 5; i++) {
    const y = 4.25 - i * 0.52;
    const h = 1.65 - i * 0.2;
    add(body, new THREE.ConeGeometry(0.24, h, 8), horn, 0, y, -0.78 - i * 0.06, -0.5 - i * 0.05, 0, 0);
  }
  add(body, new THREE.ConeGeometry(0.26, 1.3, 8), horn, -0.8, 4.05, -0.9, -0.55, 0, 0.25);
  add(body, new THREE.ConeGeometry(0.26, 1.3, 8), horn, 0.8, 4.05, -0.9, -0.55, 0, -0.25);

  // ---- 발광 아가리(가슴 중앙의 저주 구체) + 진홍 코어 ----
  add(body, new THREE.SphereGeometry(0.52, 14, 12), glow, 0, 3.02, 0.95).scale.set(1.0, 0.86, 0.5);
  add(body, new THREE.TorusGeometry(0.56, 0.1, 8, 20), fleshLight, 0, 3.02, 0.9);
  add(body, new THREE.SphereGeometry(0.36, 12, 10), crimson, 0, 2.15, 0.92).scale.set(1.0, 1.2, 0.55);

  // ---- 등쪽 촉수 2쌍 (곡선 Tube) ----
  add(body, tubeAlong([[0.65, 3.6, -0.7], [1.25, 3.2, -1.25], [1.55, 2.2, -1.5], [1.35, 1.15, -1.35]], 0.2, 6, 12), fleshLight, 0, 0, 0);
  add(body, tubeAlong([[-0.65, 3.6, -0.7], [-1.25, 3.2, -1.25], [-1.55, 2.2, -1.5], [-1.35, 1.15, -1.35]], 0.2, 6, 12), fleshLight, 0, 0, 0);
  add(body, tubeAlong([[0.35, 1.1, -0.85], [0.9, 0.75, -1.5], [0.6, 0.3, -2.1], [0.1, 0.45, -2.4]], 0.17, 6, 12), flesh, 0, 0, 0);
  add(body, tubeAlong([[-0.35, 1.1, -0.85], [-0.9, 0.75, -1.5], [-0.6, 0.3, -2.1], [-0.1, 0.45, -2.4]], 0.17, 6, 12), flesh, 0, 0, 0);

  // ---- 날개 (박쥐막 느낌: 얇게 눌린 원뿔 + 뼈대) ----
  add(body, new THREE.ConeGeometry(1.3, 2.6, 6), fleshLight, -1.9, 3.85, -0.75, 0.35, 0, 1.95).scale.set(0.12, 1, 1);
  add(body, new THREE.ConeGeometry(1.3, 2.6, 6), fleshLight, 1.9, 3.85, -0.75, 0.35, 0, -1.95).scale.set(0.12, 1, 1);

  // ---- 머리: 둥근 두개골 + 벌어진 아가리(Lathe) + 이빨 고리 + 4눈 + 곡선 뿔 ----
  const head = new THREE.Group();
  head.position.set(0, 4.62, 0.3);
  body.add(head);
  add(head, new THREE.SphereGeometry(0.92, 18, 14), flesh, 0, 0.12, 0).scale.set(1.05, 1.0, 0.96);
  add(head, latheBody([[0.12, 0.1], [0.52, -0.05], [0.6, -0.32], [0.42, -0.62], [0.14, -0.78]], 16), fleshLight, 0, -0.5, 0.42).scale.set(1.18, 1.0, 0.92);
  add(head, new THREE.TorusGeometry(0.6, 0.1, 8, 18, Math.PI), flesh, 0, -0.42, 0.62, 0, 0, 0).scale.set(1.05, 1, 1);
  for (let i = 0; i < 9; i++) {
    const a = (i / 8) * Math.PI;
    const tx = Math.cos(a) * 0.54, tz = 0.64 + Math.sin(a) * 0.02;
    add(head, new THREE.ConeGeometry(0.07, 0.26, 5), tooth, tx, -0.44 - Math.sin(a) * 0.22, tz + Math.sin(a) * 0.18, Math.PI, 0, 0);
  }
  add(head, arcHorn(0.62, 0.18, Math.PI * 0.9), horn, -0.72, 0.62, 0.02, 0, 0, 0.35);
  add(head, arcHorn(0.62, 0.18, Math.PI * 0.9), horn, 0.72, 0.62, 0.02, 0, 0, -0.35).scale.set(-1, 1, 1);
  // 눈 4개 (발광)
  add(head, new THREE.SphereGeometry(0.17, 10, 8), eyeGlow, -0.34, 0.3, 0.82);
  add(head, new THREE.SphereGeometry(0.17, 10, 8), eyeGlow, 0.34, 0.3, 0.82);
  add(head, new THREE.SphereGeometry(0.12, 8, 8), eyeGlow, -0.58, 0.14, 0.7);
  add(head, new THREE.SphereGeometry(0.12, 8, 8), eyeGlow, 0.58, 0.14, 0.7);

  // ---- 위쪽 두 팔 (피벗, 갈고리 손톱) ----
  const armL = new THREE.Group(); armL.position.set(-1.66, 3.58, 0); body.add(armL);
  add(armL, new THREE.CapsuleGeometry(0.34, 1.5, 5, 10), flesh, -0.3, -0.72, 0.12, 0, 0, 0.5);
  add(armL, new THREE.CapsuleGeometry(0.29, 1.35, 5, 10), fleshLight, -0.82, -1.98, 0.48, -0.55, 0, 0.15);
  add(armL, new THREE.ConeGeometry(0.34, 1.15, 7), horn, -0.96, -2.9, 0.95, 1.25, 0, 0.1);
  add(armL, new THREE.ConeGeometry(0.2, 0.85, 6), horn, -1.32, -2.72, 0.82, 1.25, 0, 0.55);
  add(armL, new THREE.SphereGeometry(0.38, 10, 8), fleshLight, -0.62, -1.35, 0.32);
  const armR = new THREE.Group(); armR.position.set(1.66, 3.58, 0); body.add(armR);
  add(armR, new THREE.CapsuleGeometry(0.34, 1.5, 5, 10), flesh, 0.3, -0.72, 0.12, 0, 0, -0.5);
  add(armR, new THREE.CapsuleGeometry(0.29, 1.35, 5, 10), fleshLight, 0.82, -1.98, 0.48, -0.55, 0, -0.15);
  add(armR, new THREE.ConeGeometry(0.34, 1.15, 7), horn, 0.96, -2.9, 0.95, 1.25, 0, -0.1);
  add(armR, new THREE.ConeGeometry(0.2, 0.85, 6), horn, 1.32, -2.72, 0.82, 1.25, 0, -0.55);
  add(armR, new THREE.SphereGeometry(0.38, 10, 8), fleshLight, 0.62, -1.35, 0.32);

  // ---- 아래쪽 작은 팔 2개 ----
  add(body, new THREE.CapsuleGeometry(0.2, 1.0, 4, 8), flesh, -1.12, 2.2, 0.52, -0.5, 0, 0.9);
  add(body, new THREE.CapsuleGeometry(0.2, 1.0, 4, 8), flesh, 1.12, 2.2, 0.52, -0.5, 0, -0.9);
  add(body, new THREE.ConeGeometry(0.22, 0.72, 6), horn, -1.44, 1.68, 0.98, 1.3, 0, 0.3);
  add(body, new THREE.ConeGeometry(0.22, 0.72, 6), horn, 1.44, 1.68, 0.98, 1.3, 0, -0.3);

  // ---- 다리 (둥근 체형 + 발톱) ----
  const legL = new THREE.Group(); legL.position.set(-0.78, 1.05, 0); body.add(legL);
  add(legL, new THREE.CapsuleGeometry(0.46, 0.65, 5, 10), flesh, 0, -0.42, 0);
  add(legL, new THREE.SphereGeometry(0.52, 10, 8), fleshLight, 0, -0.84, 0.22).scale.set(1.0, 0.55, 1.35);
  add(legL, new THREE.ConeGeometry(0.16, 0.5, 6), horn, -0.24, -0.86, 0.86, 1.4, 0, 0);
  add(legL, new THREE.ConeGeometry(0.16, 0.5, 6), horn, 0.24, -0.86, 0.86, 1.4, 0, 0);
  const legR = new THREE.Group(); legR.position.set(0.78, 1.05, 0); body.add(legR);
  add(legR, new THREE.CapsuleGeometry(0.46, 0.65, 5, 10), flesh, 0, -0.42, 0);
  add(legR, new THREE.SphereGeometry(0.52, 10, 8), fleshLight, 0, -0.84, 0.22).scale.set(1.0, 0.55, 1.35);
  add(legR, new THREE.ConeGeometry(0.16, 0.5, 6), horn, -0.24, -0.86, 0.86, 1.4, 0, 0);
  add(legR, new THREE.ConeGeometry(0.16, 0.5, 6), horn, 0.24, -0.86, 0.86, 1.4, 0, 0);

  return {
    group, body, parts,
    pivots: { armL, armR, legL, legR, head, wheel: null },
    chestY: 3.0, chestZ: 0.95,
    floatBase: 0
  };
}

function buildMahoraga() {
  const group = new THREE.Group();
  const parts = [];
  const add = makePartBuilder(parts);
  const M = (o) => makeBossMat(o);
  const white = M({ color: 0xf2ede2, roughness: 0.55, metalness: 0.06, emissive: 0x2a2824, emissiveIntensity: 0.35 });
  const grey = M({ color: 0xc9c4b8, roughness: 0.6, metalness: 0.1 });
  const dark = M({ color: 0x34363c, roughness: 0.48, metalness: 0.38 });
  const blade = M({ color: 0xdde4ee, roughness: 0.18, metalness: 0.95 });
  const eye = M({ color: 0xbff4ff, emissive: 0x63d8ff, emissiveIntensity: 2.6, roughness: 0.3 });
  const gold = M({ color: 0xd9b46a, roughness: 0.42, metalness: 0.75 });
  const crimson = M({ color: 0xc21a2c, roughness: 0.5, metalness: 0.12, emissive: 0x4a0810, emissiveIntensity: 0.7 });

  const body = new THREE.Group();
  group.add(body);

  // ---- 다리 (근육질 캡슐 + 구형 무릎/발) ----
  const legL = new THREE.Group(); legL.position.set(-0.68, 2.3, 0); body.add(legL);
  add(legL, new THREE.CapsuleGeometry(0.34, 1.2, 5, 10), white, 0, -0.72, 0.04);
  add(legL, new THREE.SphereGeometry(0.34, 10, 8), dark, 0, -0.08, 0);
  add(legL, new THREE.SphereGeometry(0.4, 10, 8), grey, 0, -1.5, 0.16).scale.set(1.0, 0.6, 1.35);
  add(legL, new THREE.ConeGeometry(0.16, 0.6, 6), grey, 0, -1.62, 0.78, 1.45, 0, 0);
  const legR = new THREE.Group(); legR.position.set(0.68, 2.3, 0); body.add(legR);
  add(legR, new THREE.CapsuleGeometry(0.34, 1.2, 5, 10), white, 0, -0.72, 0.04);
  add(legR, new THREE.SphereGeometry(0.34, 10, 8), dark, 0, -0.08, 0);
  add(legR, new THREE.SphereGeometry(0.4, 10, 8), grey, 0, -1.5, 0.16).scale.set(1.0, 0.6, 1.35);
  add(legR, new THREE.ConeGeometry(0.16, 0.6, 6), grey, 0, -1.62, 0.78, 1.45, 0, 0);

  // ---- 몸통: 회전체(Lathe) 역삼각형 거신 체형 + 가슴 근육 ----
  add(body, latheBody([[0.42, 2.25], [0.72, 2.5], [0.85, 2.95], [1.12, 3.5], [1.22, 4.1], [1.08, 4.6], [0.72, 4.95], [0.36, 5.1]], 18), white, 0, 0, 0).scale.set(1.0, 1.0, 0.72);
  add(body, new THREE.SphereGeometry(0.72, 12, 10), grey, -0.5, 3.9, 0.5).scale.set(1.0, 0.8, 0.55);
  add(body, new THREE.SphereGeometry(0.72, 12, 10), grey, 0.5, 3.9, 0.5).scale.set(1.0, 0.8, 0.55);
  // 가슴 금장 십자 무늬 (얇은 튜브) + 진홍 코어
  add(body, new THREE.CylinderGeometry(0.05, 0.05, 1.5, 6), gold, 0, 3.8, 0.78);
  add(body, new THREE.CylinderGeometry(0.05, 0.05, 1.15, 6), gold, 0, 4.05, 0.78, 0, 0, Math.PI / 2);
  add(body, new THREE.SphereGeometry(0.3, 12, 10), crimson, 0, 3.5, 0.82).scale.set(1, 1, 0.6);
  // 갈비뼈
  for (let i = 0; i < 3; i++) {
    add(body, new THREE.TorusGeometry(0.9 - i * 0.07, 0.055, 6, 16, Math.PI * 1.1), grey, 0, 3.1 + i * 0.26, 0.2, Math.PI / 2, 0, -Math.PI * 0.05).scale.set(1, 1, 0.7);
  }
  // 어깨
  add(body, new THREE.SphereGeometry(0.68, 14, 12), white, -1.34, 4.52, 0);
  add(body, new THREE.SphereGeometry(0.68, 14, 12), white, 1.34, 4.52, 0);
  add(body, new THREE.ConeGeometry(0.26, 1.1, 8), grey, -1.62, 5.05, -0.1, -0.25, 0, 0.65);
  add(body, new THREE.ConeGeometry(0.26, 1.1, 8), grey, 1.62, 5.05, -0.1, -0.25, 0, -0.65);

  // ---- 머리: 구형 두개골 + 턱 + 4눈 + 뿔 ----
  const head = new THREE.Group();
  head.position.set(0, 5.32, 0.05);
  body.add(head);
  add(head, new THREE.SphereGeometry(0.4, 16, 12), white, 0, 0, 0).scale.set(0.9, 1.08, 0.95);
  add(head, latheBody([[0.18, -0.08], [0.32, -0.22], [0.24, -0.42], [0.08, -0.5]], 14), grey, 0, -0.28, 0.14).scale.set(1.05, 1, 0.85);
  for (const ex of [-0.15, 0.15]) {
    add(head, new THREE.SphereGeometry(0.075, 8, 6), eye, ex, 0.12, 0.33);
    add(head, new THREE.SphereGeometry(0.06, 8, 6), eye, ex, -0.02, 0.34);
  }
  add(head, new THREE.ConeGeometry(0.1, 0.55, 7), grey, -0.26, 0.52, 0, 0, 0, 0.3);
  add(head, new THREE.ConeGeometry(0.1, 0.55, 7), grey, 0.26, 0.52, 0, 0, 0, -0.3);
  add(head, new THREE.SphereGeometry(0.1, 8, 6), gold, 0, 0.34, 0.26); // 이마 금장

  // ---- 여덟 바퀴 (머리 위 후광): 토러스 + 원통 살 + 허브 ----
  const wheel = new THREE.Group();
  wheel.position.set(0, 7.0, -0.08);
  body.add(wheel);
  add(wheel, new THREE.TorusGeometry(1.28, 0.11, 8, 36), dark, 0, 0, 0);
  add(wheel, new THREE.TorusGeometry(0.86, 0.045, 6, 28), gold, 0, 0, 0);
  for (let i = 0; i < 4; i++) {
    add(wheel, new THREE.CylinderGeometry(0.045, 0.045, 2.5, 6), dark, 0, 0, 0, 0, 0, (Math.PI / 4) * i);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    add(wheel, new THREE.SphereGeometry(0.1, 8, 6), gold, Math.cos(a) * 1.28, Math.sin(a) * 1.28, 0);
  }
  add(wheel, new THREE.SphereGeometry(0.22, 10, 8), gold, 0, 0, 0);

  // ---- 오른팔: 팔척검 (긴 곡선 칼날 — 원뿔/팔면체 변형) ----
  const armR = new THREE.Group();
  armR.position.set(1.36, 4.48, 0);
  body.add(armR);
  add(armR, new THREE.CapsuleGeometry(0.28, 1.2, 5, 10), white, 0, -0.7, 0);
  add(armR, new THREE.SphereGeometry(0.3, 10, 8), dark, 0, -1.45, 0);
  add(armR, new THREE.CylinderGeometry(0.14, 0.16, 3.4, 8), blade, 0.16, -2.55, 0.3, 0.12, 0, 0.06).scale.set(0.42, 1, 1.9);
  add(armR, new THREE.ConeGeometry(0.55, 1.6, 6), blade, 0.27, -4.52, 0.56, Math.PI + 0.12, 0, 0.06).scale.set(0.3, 0.9, 0.95);
  add(armR, new THREE.TorusGeometry(0.3, 0.07, 6, 14), gold, 0.04, -1.12, 0.16, Math.PI / 2, 0, 0);

  // ---- 왼팔 ----
  const armL = new THREE.Group();
  armL.position.set(-1.36, 4.48, 0);
  body.add(armL);
  add(armL, new THREE.CapsuleGeometry(0.28, 1.2, 5, 10), white, 0, -0.7, 0);
  add(armL, new THREE.CapsuleGeometry(0.25, 1.15, 5, 10), grey, 0, -1.9, 0.12, -0.18, 0, 0);
  add(armL, new THREE.SphereGeometry(0.42, 12, 10), white, 0, -2.74, 0.3);

  return {
    group, body, parts,
    pivots: { armL, armR, legL, legR, head, wheel },
    chestY: 3.9, chestZ: 0.7,
    floatBase: 0
  };
}

function buildPhantom() {
  const group = new THREE.Group();
  const parts = [];
  const add = makePartBuilder(parts);
  const M = (o) => makeBossMat(o);
  // v4 — 밤에도 또렷이 보이게 어두운 재짝을 밝은 남색으로 상향
  const jacket = M({ color: 0x1e3158, roughness: 0.68, metalness: 0.06, emissive: 0x0a1630, emissiveIntensity: 0.5 });
  const jacket2 = M({ color: 0x2c4a82, roughness: 0.62, metalness: 0.06, emissive: 0x102040, emissiveIntensity: 0.4 });
  const pants = M({ color: 0x16223c, roughness: 0.78, metalness: 0.03 });
  const skin = M({ color: 0xf6dcc8, roughness: 0.52, metalness: 0.02 });
  const hair = M({ color: 0xf7fbff, roughness: 0.45, metalness: 0.06, emissive: 0x8fc4e8, emissiveIntensity: 0.5 });
  const blind = M({ color: 0x1c3a55, roughness: 0.4, metalness: 0.3, emissive: 0x39b9ff, emissiveIntensity: 2.0 });
  const eyeGlow = M({ color: 0xe6faff, emissive: 0x6fe0ff, emissiveIntensity: 2.8, roughness: 0.3 });
  const cyan = M({ color: 0x5ad0ff, emissive: 0x2b9bd6, emissiveIntensity: 1.3, roughness: 0.45 });
  const orbMat = new THREE.MeshBasicMaterial({ color: 0x63d2ff, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const orbRed = new THREE.MeshBasicMaterial({ color: 0xff5a64, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });

  const body = new THREE.Group();
  group.add(body);

  // ---- 다리 (캡슐 + 구형 신발) ----
  const legL = new THREE.Group(); legL.position.set(-0.26, 2.6, 0); body.add(legL);
  add(legL, new THREE.CapsuleGeometry(0.16, 1.0, 4, 8), pants, 0, -0.6, 0);
  add(legL, new THREE.SphereGeometry(0.2, 10, 8), jacket, 0, -1.28, 0.14).scale.set(0.95, 0.62, 1.5);
  const legR = new THREE.Group(); legR.position.set(0.26, 2.6, 0); body.add(legR);
  add(legR, new THREE.CapsuleGeometry(0.16, 1.0, 4, 8), pants, 0, -0.6, 0);
  add(legR, new THREE.SphereGeometry(0.2, 10, 8), jacket, 0, -1.28, 0.14).scale.set(0.95, 0.62, 1.5);

  // ---- 몸통 (하이칼라 재킷: Lathe 로 허리에서 어깨로 퍼지는 실루엣) ----
  add(body, latheBody([[0.3, 2.56], [0.44, 2.75], [0.42, 3.2], [0.5, 3.7], [0.6, 4.05], [0.42, 4.28], [0.24, 4.38]], 18), jacket, 0, 0, 0).scale.set(1.0, 1.0, 0.66);
  add(body, new THREE.TorusGeometry(0.34, 0.1, 8, 18), jacket2, 0, 4.18, 0, Math.PI / 2, 0, 0).scale.set(1, 1, 0.75);
  // 재킷 자락 (곡면 튜브)
  add(body, tubeAlong([[-0.3, 2.95, -0.2], [-0.4, 2.3, -0.3], [-0.34, 1.7, -0.32]], 0.13, 6, 8), jacket, 0, 0, 0);
  add(body, tubeAlong([[0.3, 2.95, -0.2], [0.4, 2.3, -0.3], [0.34, 1.7, -0.32]], 0.13, 6, 8), jacket, 0, 0, 0);
  // 벨트/포인트
  add(body, new THREE.TorusGeometry(0.42, 0.045, 6, 18), cyan, 0, 2.72, 0, Math.PI / 2, 0, 0).scale.set(1, 1, 0.68);
  // 가슴 단추 라인
  add(body, new THREE.CylinderGeometry(0.022, 0.022, 1.3, 6), cyan, 0, 3.5, 0.3, 0.12, 0, 0);

  // ---- 머리: 구형 + 눈가리개(토러스 밴드) + 하얀 머리카락(구+뿔 모발) ----
  const head = new THREE.Group();
  head.position.set(0, 4.56, 0.02);
  body.add(head);
  add(head, new THREE.SphereGeometry(0.34, 16, 12), skin, 0, 0, 0);
  add(head, new THREE.TorusGeometry(0.35, 0.09, 8, 20), blind, 0, 0.04, 0, Math.PI / 2, 0, 0).scale.set(1.0, 1.0, 0.98);
  // v4 — 눈가리개 위로 번지는 발광 육안 (밤에도 또렷한 고대비 포인트)
  add(head, new THREE.SphereGeometry(0.075, 10, 8), eyeGlow, -0.14, 0.05, 0.33);
  add(head, new THREE.SphereGeometry(0.075, 10, 8), eyeGlow, 0.14, 0.05, 0.33);
  add(head, new THREE.SphereGeometry(0.4, 14, 10), hair, 0, 0.18, -0.06).scale.set(1.06, 0.86, 1.06);
  add(head, new THREE.ConeGeometry(0.14, 0.44, 6), hair, -0.2, 0.42, 0.18, 0.25, 0, 0.35);
  add(head, new THREE.ConeGeometry(0.15, 0.5, 6), hair, 0.02, 0.48, 0.2, 0.3, 0, 0);
  add(head, new THREE.ConeGeometry(0.14, 0.44, 6), hair, 0.22, 0.42, 0.18, 0.25, 0, -0.35);

  // ---- 팔 + 손끝의 빛 구체 (캡슐 팔, 구형 손) ----
  const armL = new THREE.Group(); armL.position.set(-0.66, 3.85, 0); body.add(armL);
  add(armL, new THREE.CapsuleGeometry(0.13, 0.7, 4, 8), jacket, 0, -0.45, 0);
  add(armL, new THREE.CapsuleGeometry(0.12, 0.75, 4, 8), jacket2, 0, -1.2, 0.14, -0.32, 0, 0);
  add(armL, new THREE.SphereGeometry(0.13, 10, 8), skin, 0, -1.76, 0.42);
  const orbL = add(armL, new THREE.SphereGeometry(0.23, 14, 10), orbMat, 0, -1.88, 0.62);
  orbL.castShadow = false;
  const armR = new THREE.Group(); armR.position.set(0.66, 3.85, 0); body.add(armR);
  add(armR, new THREE.CapsuleGeometry(0.13, 0.7, 4, 8), jacket, 0, -0.45, 0);
  add(armR, new THREE.CapsuleGeometry(0.12, 0.75, 4, 8), jacket2, 0, -1.2, 0.14, -0.32, 0, 0);
  add(armR, new THREE.SphereGeometry(0.13, 10, 8), skin, 0, -1.76, 0.42);
  const orbR = add(armR, new THREE.SphereGeometry(0.23, 14, 10), orbRed, 0, -1.88, 0.62);
  orbR.castShadow = false;

  return {
    group, body, parts,
    pivots: { armL, armR, legL, legR, head, wheel: null, orbL, orbR },
    chestY: 3.4, chestZ: 0.6,
    floatBase: 1.25
  };
}

const BUILDERS = { cursed: buildCursed, mahoraga: buildMahoraga, phantom: buildPhantom };

/* ================================================================== */
/*  Boss 월드 엔티티                                                    */
/* ================================================================== */
export class Boss {
  constructor(typeId, x, z, manager) {
    this.typeId = typeId;
    this.type = BOSS_TYPES[typeId];
    this.manager = manager;
    this.alive = true;
    this.group = new THREE.Group();
    this.group.position.set(x, 0, z); // v4 — 항상 지면 위(y = 0), 카메라 밑/뒤로 파고들지 않음

    const built = BUILDERS[typeId]();
    this.body = built.body;
    this.parts = built.parts;
    this.pivots = built.pivots;
    this.chestY = built.chestY;
    this.chestZ = built.chestZ;
    this.floatBase = built.floatBase;
    this.group.add(built.body);
    // built.group 자체는 사용하지 않음 (built.group 의 자식 = body)
    if (built.group !== built.body && built.group.parent === null) {
      while (built.group.children.length) built.body.add(built.group.children[0]);
    }
    // v4 — 모든 몸체 메시는 항상 보이고 frustumCulled=false, 머티리얼 FrontSide 로 고정
    this.group.traverse((o) => {
      if (o.isMesh) {
        o.visible = true;
        o.frustumCulled = false;
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach((m) => { m.side = THREE.FrontSide; m.visible = true; });
          else { o.material.side = THREE.FrontSide; o.material.visible = true; }
        }
      }
    });
    manager.scene.add(this.group);

    this.radius = this.type.radius;
    this.height = this.type.height;
    this.maxHeight = this.height + 1.2;

    this.vel = { x: 0, z: 0 };
    this.t = Math.random() * 10;
    this.appearT = 0;
    this.stagger = 0;
    this.hitChain = 0;
    this.hitChainT = 0;
    this.attackCd = rand(0.8, 1.6);
    this.attackT = 0;       // 윈드업 카운트다운
    this.attacking = false;
    this.moveAmt = 0;
    // 내부 소멸 수치 (화면에 표시하지 않음)
    this.combat = createBossCombatState();
    this.dying = false;
    this.deathT = 0;
    this.deathDur = 1.15;
    this.group.scale.setScalar(0.2);
  }

  get position() { return this.group.position; }

  knockback(dir, power) {
    const p = clamp(power, 0, 30);
    this.vel.x += dir.x * p * 0.45;
    this.vel.z += dir.z * p * 0.45;
  }

  /** 기술 피격 리액션 — 누적 피해가 차거나 치명타면 완전 소멸 */
  applyHit(info = {}) {
    if (!this.alive || this.dying) return;
    const force = info.force ?? 12;
    let dx = this.group.position.x - (info.fromX ?? this.group.position.x - 1);
    let dz = this.group.position.z - (info.fromZ ?? this.group.position.z);
    const len = Math.hypot(dx, dz);
    if (len < 0.001) { dx = rand(-1, 1); dz = rand(-1, 1); } else { dx /= len; dz /= len; }
    const dir = { x: dx, z: dz };

    const res = applyBossHit(this.combat, info);
    if (res.dead) {
      this.die(dir, info);
      return;
    }

    // 생존: 넉백 + 경직
    this.hitChain++;
    this.hitChainT = 1.25;
    this.knockback(dir, Math.max(6, force));
    this.stagger = Math.max(this.stagger, force >= 18 ? 0.85 : 0.5);
    this.attacking = false;
    this.attackT = 0;
    if (this.manager.audio) this.manager.audio.hit(force >= 18 ? 0.9 : 0.5);
  }

  /** 완전 소멸 — 산산조각 폭발 + 연기, 씬에서 영구 제거 (재조립 없음) */
  die(dir, info = {}) {
    if (!this.alive || this.dying) return;
    this.dying = true;
    this.alive = false;
    this.deathT = 0;
    this.stagger = 0;
    this.attacking = false;
    this.attackT = 0;
    this.vel.x = 0; this.vel.z = 0;

    // 파츠별 폭발 속도/회전 (사방으로 흩어지며 축소·소멸)
    for (const p of this.parts) {
      const vx = rand(-1, 1) + (dir ? dir.x * 0.9 : 0);
      const vy = rand(-0.15, 1.1);
      const vz = rand(-1, 1) + (dir ? dir.z * 0.9 : 0);
      const l = Math.hypot(vx, vy, vz) || 1;
      const sp = rand(7, 16);
      p.dx = (vx / l) * sp;
      p.dy = (vy / l) * sp + rand(2.5, 7);
      p.dz = (vz / l) * sp;
      p.srx = rand(-7, 7); p.sry = rand(-7, 7); p.srz = rand(-7, 7);
    }

    const pos = this.group.position;
    const D = this.manager.destruction;
    const cy = (this.body ? this.body.position.y : 0) + this.chestY;
    D.spawnFlash({ x: pos.x, y: cy, z: pos.z }, 1.0, 8, 0xffffff, 0.28, 0.95);
    D.spawnFlash({ x: pos.x, y: cy, z: pos.z }, 1.4, 9, this.type.color, 0.42, 0.9);
    D.spawnRing({ x: pos.x, y: 0.12, z: pos.z }, 0.6, this.radius * 5.2, this.type.color, 0.7, 0.9);
    D.spawnRing({ x: pos.x, y: 0.12, z: pos.z }, 0.4, this.radius * 3.4, 0xffffff, 0.5, 0.7);
    D.spawnRing({ x: pos.x, y: cy, z: pos.z }, 0.5, this.radius * 3.2, 0xffffff, 0.45, 0.55);
    for (let i = 0; i < 36; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = rand(0.5, this.radius * 1.2);
      D.spawnDust(pos.x + Math.cos(a) * rr, rand(0.5, this.height), pos.z + Math.sin(a) * rr, {
        color: 0x3d3540, life: rand(0.9, 2.2), size0: 1.6, size1: rand(5, 9), alpha: 0.55,
        vx: Math.cos(a) * rand(1, 4), vy: rand(0.5, 2.5), vz: Math.sin(a) * rand(1, 4), drag: 1.2, gravity: 0.2
      });
    }
    for (let i = 0; i < 44; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(4, 18);
      D.spawnGlow(pos.x + rand(-1.5, 1.5), cy + rand(-2, 2), pos.z + rand(-1.5, 1.5), {
        color: i % 2 ? 0xffffff : this.type.color, vx: Math.cos(a) * sp, vy: rand(1, 10), vz: Math.sin(a) * sp,
        life: rand(0.4, 1.1), size0: rand(0.5, 1.4), size1: 0.05, alpha: 1, drag: 1.8, gravity: 3
      });
    }
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      D.spawnDebris(pos.x + rand(-1.5, 1.5), cy + rand(-2, 2), pos.z + rand(-1.5, 1.5), {
        vx: Math.cos(a) * rand(4, 12), vy: rand(3, 12), vz: Math.sin(a) * rand(4, 12),
        size: rand(0.35, 0.9), color: 0x2a2230, spin: 6, life: rand(4, 7)
      });
    }
    if (this.manager.audio) {
      if (this.manager.audio.bossDeath) this.manager.audio.bossDeath();
      else this.manager.audio.hit(1.0);
      this.manager.audio.collapse();
    }
    if (this.manager.player && this.manager.player.addShake) this.manager.player.addShake(0.7);
    this.manager._emitChange();
  }

  _updateDeath(dt) {
    this.deathT += dt;
    const k = Math.min(1, this.deathT / this.deathDur);
    const ease = 1 - Math.pow(1 - k, 2);
    for (const p of this.parts) {
      p.mesh.position.set(
        p.bx + (p.dx || 0) * ease * 1.1,
        p.by + (p.dy || 0) * ease * 1.1 - ease * ease * 2.5,
        p.bz + (p.dz || 0) * ease * 1.1
      );
      p.mesh.rotation.set(p.brx + (p.srx || 0) * ease, p.bry + (p.sry || 0) * ease, p.brz + (p.srz || 0) * ease);
      const s = Math.max(0.001, 1 - k * k);
      p.mesh.scale.setScalar(s);
    }
    if (Math.random() < 0.7) {
      const pos = this.group.position;
      this.manager.destruction.spawnDust(
        pos.x + rand(-2, 2), rand(1, this.height * 0.9), pos.z + rand(-2, 2),
        { color: 0x3d3540, life: rand(0.6, 1.4), size0: 1.5, size1: 6, alpha: 0.45, vy: rand(0.2, 1.5) }
      );
      if (Math.random() < 0.5) {
        this.manager.destruction.spawnGlow(
          pos.x + rand(-2.2, 2.2), rand(0.8, this.height * 0.7), pos.z + rand(-2.2, 2.2),
          { color: this.type.color, vx: rand(-4, 4), vy: rand(1, 5), vz: rand(-4, 4), life: rand(0.3, 0.8), size0: rand(0.4, 0.9), size1: 0.04, alpha: 0.9 }
        );
      }
    }
    if (k >= 1) {
      // 씬에서 완전히 제거 (조용히 dispose + 목록에서 제거)
      this.manager.removeBoss(this, true);
    }
  }

  update(dt, playerPos, player) {
    if (!this.alive && !this.dying) return;
    this.t += dt;
    // v4 — 주령은 항상 지면 위(y >= 0)에 존재
    if (this.group.position.y < 0) this.group.position.y = 0;

    // 소멸 중 — 흩어져 사라지는 연출만 진행 후 씬에서 제거
    if (this.dying) {
      this._updateDeath(dt);
      return;
    }

    // 등장 스케일
    if (this.appearT < 0.55) {
      this.appearT += dt;
      const k = clamp(this.appearT / 0.55, 0, 1);
      this.group.scale.setScalar(0.2 + 0.8 * (1 - Math.pow(1 - k, 2)));
    }

    // 체인 타이머
    if (this.hitChainT > 0) {
      this.hitChainT -= dt;
      if (this.hitChainT <= 0) this.hitChain = 0;
    }

    const gx = this.group.position.x, gz = this.group.position.z;
    let dx = playerPos.x - gx;
    let dz = playerPos.z - gz;
    const dist = Math.hypot(dx, dz) || 0.001;
    const nx = dx / dist, nz = dz / dist;

    // v4 — 플레이어 앞 최소 거리(BOSS_MIN_DIST 6.5m) 유지: 너무 가까우면 뒤로 물러난다
    if (!this.dying && dist < BOSS_MIN_DIST) {
      const push = (BOSS_MIN_DIST - dist) + 0.05;
      const bx = gx - nx * push;
      const bz = gz - nz * push;
      if (this.manager.world.isFreeSpot(bx, bz, this.radius * 0.62, 2.2)) {
        this.group.position.x = clamp(bx, -140, 140);
        this.group.position.z = clamp(bz, -140, 140);
      }
    }

    // 넉백 속도 적용
    if (Math.abs(this.vel.x) > 0.01 || Math.abs(this.vel.z) > 0.01) {
      const nx2 = gx + this.vel.x * dt;
      const nz2 = gz + this.vel.z * dt;
      if (this.manager.world.isFreeSpot(nx2, gz, this.radius * 0.65, 2.2)) this.group.position.x = clamp(nx2, -140, 140);
      else this.vel.x *= -0.15;
      if (this.manager.world.isFreeSpot(this.group.position.x, nz2, this.radius * 0.65, 2.2)) this.group.position.z = clamp(nz2, -140, 140);
      else this.vel.z *= -0.15;
      const damp = Math.exp(-4.5 * dt);
      this.vel.x *= damp; this.vel.z *= damp;
    }

    // ---- 경직 ----
    if (this.stagger > 0) {
      this.stagger -= dt;
      // 뒤로 젖힘
      this.body.rotation.x = -Math.min(0.35, this.stagger * 0.5);
      this._animate(dt, 0);
      return;
    }
    this.body.rotation.x += (0 - this.body.rotation.x) * Math.min(1, dt * 8);

    // ---- 시선 회전 ----
    const targetYaw = Math.atan2(nx, nz);
    this.group.rotation.y = dampAngle(this.group.rotation.y, targetYaw, 4.0, dt);

    // ---- 공격 중 ----
    if (this.attacking) {
      this.attackT -= dt;
      // 윈드업 자세
      this._animateAttackWindup();
      if (this.attackT <= 0) {
        this.attacking = false;
        this._strike(player, playerPos, nx, nz, dist);
        this.attackCd = this.type.attackCooldown * rand(0.85, 1.2);
      }
      return;
    }

    this.attackCd -= dt;

    // ---- 이동 ----
    const T = this.type;
    let moveDir = 0; // +1 접근, -1 후퇴
    if (T.projectile && T.meleeRange === 0) {
      if (dist > T.preferredRange + 2) moveDir = 1;
      else if (dist < T.preferredRange - 3.5) moveDir = -1;
    } else {
      const stopAt = Math.max(BOSS_MIN_DIST + 0.4, T.meleeRange * 0.72);
      if (dist > stopAt) moveDir = 1;
    }
    if (dist < BOSS_MIN_DIST) moveDir = -1;

    let moved = 0;
    if (moveDir !== 0) {
      const sp = T.speed * (moveDir > 0 ? 1 : 0.65) * (this.stagger > 0 ? 0 : 1);
      const vx = nx * moveDir * sp;
      const vz = nz * moveDir * sp;
      const px = gx + vx * dt;
      const pz = gz + vz * dt;
      const okX = this.manager.world.isFreeSpot(px, gz, this.radius * 0.62, 2.2);
      const okZ = this.manager.world.isFreeSpot(gx, pz, this.radius * 0.62, 2.2);
      if (okX) this.group.position.x = clamp(px, -140, 140);
      if (okZ) this.group.position.z = clamp(pz, -140, 140);
      if (okX || okZ) moved = 1;
      // 다른 보스와 겹치지 않게
      for (const other of this.manager.bosses) {
        if (other === this || !other.alive) continue;
        const ox = this.group.position.x - other.group.position.x;
        const oz = this.group.position.z - other.group.position.z;
        const od = Math.hypot(ox, oz);
        const minD = this.radius + other.radius + 0.5;
        if (od > 0.001 && od < minD) {
          const push = (minD - od) * 0.5;
          this.group.position.x += (ox / od) * push;
          this.group.position.z += (oz / od) * push;
        }
      }
    }
    this.moveAmt += (moved - this.moveAmt) * Math.min(1, dt * 6);

    // ---- 공격 시작 판정 ----
    if (this.attackCd <= 0) {
      if (T.meleeRange > 0) {
        if (dist <= T.meleeRange + 1.5) {
          this.attacking = true;
          this.attackT = T.windup;
          this.manager.audio && this.manager.audio.bossShot();
        }
      } else if (T.projectile) {
        if (dist <= T.preferredRange + 8 && dist >= 2.5) {
          this.attacking = true;
          this.attackT = T.windup;
        }
      }
    }

    this._animate(dt, this.moveAmt);
  }

  _animate(dt, moveAmt) {
    const T = this.type;
    const bob = Math.sin(this.t * (T.float ? 1.6 : 2.2)) * (T.float ? 0.22 : 0.09);
    const hover = T.float ? this.floatBase + bob : 0;
    this.body.position.y = hover;

    const P = this.pivots;
    const sw = Math.sin(this.t * 5.2) * 0.55 * moveAmt;

    if (this.typeId === 'cursed') {
      P.armL.rotation.x = Math.sin(this.t * 2.0) * 0.2 - 0.15;
      P.armR.rotation.x = Math.sin(this.t * 2.0 + 1.2) * 0.2 - 0.15;
      P.armL.rotation.z = Math.sin(this.t * 1.5) * 0.08;
      P.armR.rotation.z = -Math.sin(this.t * 1.5) * 0.08;
      P.legL.rotation.x = sw;
      P.legR.rotation.x = -sw;
      P.head.rotation.y = Math.sin(this.t * 0.9) * 0.15;
    } else if (this.typeId === 'mahoraga') {
      if (P.wheel) P.wheel.rotation.z += dt * (this.attacking ? 5 : 1.15 + moveAmt * 1.5);
      P.armL.rotation.x = Math.sin(this.t * 1.8) * 0.12 + sw * 0.5;
      P.armR.rotation.x = -0.12 + Math.sin(this.t * 1.6) * 0.06 - sw * 0.25;
      P.armR.rotation.z = -0.08;
      P.legL.rotation.x = sw;
      P.legR.rotation.x = -sw;
      P.head.rotation.y = Math.sin(this.t * 0.7) * 0.1;
    } else {
      // phantom
      P.armL.rotation.x = Math.sin(this.t * 1.7) * 0.14 - 0.25;
      P.armR.rotation.x = Math.sin(this.t * 1.7 + 1.5) * 0.14 - 0.25;
      P.armL.rotation.z = 0.28 + Math.sin(this.t * 1.3) * 0.06;
      P.armR.rotation.z = -0.28 - Math.sin(this.t * 1.3) * 0.06;
      P.legL.rotation.x = sw * 0.6 + 0.12;
      P.legR.rotation.x = -sw * 0.6 - 0.05;
      const pulse = 1 + Math.sin(this.t * 5.5) * 0.14;
      if (P.orbL) P.orbL.scale.setScalar(pulse);
      if (P.orbR) P.orbR.scale.setScalar(pulse);
    }
  }

  _animateAttackWindup() {
    const P = this.pivots;
    if (this.typeId === 'mahoraga') {
      const k = clamp(1 - this.attackT / this.type.windup, 0, 1);
      // 칼을 위로 치켜올림
      P.armR.rotation.x = -0.15 - k * 2.1;
      if (P.wheel) P.wheel.rotation.z += 0.22;
      this.body.rotation.x = -k * 0.18;
    } else if (this.typeId === 'phantom') {
      const k = clamp(1 - this.attackT / this.type.windup, 0, 1);
      P.armL.rotation.x = -0.25 - k * 1.1;
      P.armR.rotation.x = -0.25 - k * 1.1;
      if (P.orbL) P.orbL.scale.setScalar(1 + k * 0.7);
      if (P.orbR) P.orbR.scale.setScalar(1 + k * 0.7);
    } else if (this.typeId === 'cursed') {
      const k = clamp(1 - this.attackT / this.type.windup, 0, 1);
      P.head.rotation.x = -k * 0.5; // 머리를 들어올림
    }
  }

  _strike(player, playerPos, nx, nz, dist) {
    const T = this.type;
    const pos = this.group.position;
    const D = this.manager.destruction;

    if (T.meleeRange > 0) {
      // ---- 근접 강타 (마하라가) ----
      const P = this.pivots;
      if (this.typeId === 'mahoraga') {
        // 착지 순간 팔이 내려옴 (애니메이션은 자연 회복)
        this.body.rotation.x = 0.28;
      }
      const impactX = pos.x + nx * Math.min(dist, T.meleeRange);
      const impactZ = pos.z + nz * Math.min(dist, T.meleeRange);
      D.spawnRing({ x: impactX, y: 0.12, z: impactZ }, 1.2, T.meleeRange * 1.25, 0x9fe8ff, 0.55, 0.85);
      D.spawnRing({ x: pos.x, y: 0.12, z: pos.z }, 1.5, T.meleeRange * 1.8, 0xffffff, 0.7, 0.5);
      D.spawnFlash({ x: impactX, y: 0.8, z: impactZ }, 0.8, 4.5, 0xbfefff, 0.25, 0.8);
      for (let i = 0; i < 16; i++) {
        const a = Math.random() * Math.PI * 2;
        D.spawnDust(impactX + Math.cos(a) * rand(0.5, 2.5), rand(0.3, 1.2), impactZ + Math.sin(a) * rand(0.5, 2.5), {
          color: 0xa7a39a, life: rand(0.7, 1.6), size0: 1.4, size1: rand(4, 7), alpha: 0.55,
          vx: Math.cos(a) * rand(2, 6), vy: rand(0.5, 2.5), vz: Math.sin(a) * rand(2, 6)
        });
      }
      for (let i = 0; i < 14; i++) {
        const a = Math.random() * Math.PI * 2;
        D.spawnDebris(impactX + Math.cos(a) * rand(0.4, 2), 0.5, impactZ + Math.sin(a) * rand(0.4, 2), {
          vx: Math.cos(a) * rand(4, 10), vy: rand(4, 11), vz: Math.sin(a) * rand(4, 10),
          size: rand(0.25, 0.7), color: 0x8f9297, spin: 5, life: 4
        });
      }
      if (this.manager.audio) this.manager.audio.boom(0.75, { f0: 90, f1: 30, dur: 0.8, noiseF0: 900, noiseF1: 80 });
      // 플레이어 타격
      if (dist <= T.meleeRange + 1.8) {
        this.manager.hitPlayer(nx, nz, 14, pos);
      } else {
        player.addShake(0.25);
      }
      return;
    }

    // ---- 원거리 투사체 ----
    if (T.projectile) {
      if (this.manager.audio) this.manager.audio.bossShot();
      const count = T.projectile.count || 1;
      const originX = pos.x + nx * 1.2;
      const originY = this.body.position.y + this.chestY;
      const originZ = pos.z + nz * 1.2;
      const targetX = playerPos.x;
      const targetY = playerPos.y + 1.2;
      const targetZ = playerPos.z;
      let bdx = targetX - originX, bdy = targetY - originY, bdz = targetZ - originZ;
      const bl = Math.hypot(bdx, bdy, bdz) || 1;
      bdx /= bl; bdy /= bl; bdz /= bl;

      for (let i = 0; i < count; i++) {
        const spread = (count > 1 ? (i - (count - 1) / 2) : 0) * (T.projectile.spread || 0.2);
        // 수평 회전(좌우)만
        const cos = Math.cos(spread), sin = Math.sin(spread);
        const vx = (bdx * cos + bdz * sin) * T.projectile.speed;
        const vz = (-bdx * sin + bdz * cos) * T.projectile.speed;
        const color = (T.projectile.altColor && i % 2 === 1) ? T.projectile.altColor : T.projectile.color;
        this.manager.fireProjectile(this, originX, originY, originZ, vx, bdy * T.projectile.speed, vz, {
          color, size: T.projectile.size, push: T.projectile.push
        });
      }
      // 캐스팅 위치 섬광
      D.spawnFlash({ x: originX, y: originY, z: originZ }, 0.4, 1.8, T.projectile.color, 0.22, 0.8);
    }
  }

  dispose() {
    this.alive = false;
    this.dying = false;
    this.manager.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.isMesh) {
        if (o.geometry) o.geometry.dispose();
        if (o.material && o.material.dispose) o.material.dispose();
      }
    });
  }
}

/** v3 — 최대 동시 소환 주령 수 (넉넉히 상향) */
export const BOSS_MAX_COUNT = 36;

/**
 * v3 — N마리 원형/부채꼴 대형 오프셋 (로컬 좌표: fx=오른쪽, fz=앞쪽).
 * 1마리 → 중심 1점, 3/5마리 → 중심 + 고리(부채꼴), 10마리 → 여러 겹 원형 대형.
 * 순수 함수라 Node 단위 검사로 간격을 검증합니다.
 */
export function formationOffsets(count, spacing = 6.5) {
  const n = Math.max(1, Math.min(40, Math.floor(Number(count) || 1)));
  const out = [];
  if (n === 1) return [{ fx: 0, fz: 0 }];
  const golden = Math.PI * (3 - Math.sqrt(5)); // 황금각 나선 → 겹치지 않는 균일 간격
  out.push({ fx: 0, fz: 0 });
  for (let i = 1; i < n; i++) {
    const r = spacing * Math.sqrt(i) * 0.92;
    const a = i * golden;
    out.push({ fx: Math.cos(a) * r, fz: Math.sin(a) * r });
  }
  return out;
}

/* ================================================================== */
/*  BossManager                                                        */
/* ================================================================== */
export class BossManager {
  constructor({ scene, world, destruction, audio, player, techniquesRef }) {
    this.scene = scene;
    this.world = world;
    this.destruction = destruction;
    this.audio = audio;
    this.player = player;
    this.techniquesRef = techniquesRef; // { get current() → techniques }

    this.bosses = [];
    this.projectiles = [];
    this._idSeq = 0;
    this.projGeo = new THREE.SphereGeometry(1, 16, 12);
    this.projMats = new Map();
    this.onChange = null; // 소환/제거 시 UI 갱신용 콜백
  }

  _emitChange() {
    if (this.onChange) this.onChange();
  }

  _projMat(color) {
    let m = this.projMats.get(color);
    if (!m) {
      m = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending,
        depthWrite: false, toneMapped: false
      });
      this.projMats.set(color, m);
    }
    return m;
  }

  /** 바라보는 방향의 지면 좌표 계산 — v4: 정면 10~20m 시야 중앙, 절대 6.5m 미만 금지 */
  computeSpawnPoint(origin, dir, radius = 2.8) {
    let dx = dir.x, dz = dir.z;
    const hl = Math.hypot(dx, dz);
    if (hl < 1e-4) { dx = 0; dz = -1; } else { dx /= hl; dz /= hl; }
    // 시선이 땅을 보고 있으면 그 지점(10~20m 로 클램프), 아니면 정면 14m
    let t0 = 14;
    if (dir.y < -0.04) {
      const tg = (0 - origin.y) / dir.y;
      if (tg > 4 && tg < 40) t0 = clamp(tg, BOSS_SPAWN_RANGE.min, BOSS_SPAWN_RANGE.max);
    }
    t0 = clamp(t0, BOSS_SPAWN_RANGE.min, BOSS_SPAWN_RANGE.max);
    // 가까운 순서가 아닌 "의도한 거리 → 양옆으로 조금씩 밀기" 순서로 자유 지점 탐색
    const tryAngles = [0, 0.18, -0.18, 0.36, -0.36, 0.55, -0.55];
    const tryDists = [t0, t0 + 2, t0 - 2, t0 + 4, t0 - 4, 12, 10, 18, 20, 8];
    for (const td of tryDists) {
      const tt = Math.max(BOSS_MIN_DIST + 0.5, td);
      for (const ang of tryAngles) {
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const rx = dx * ca - dz * sa;
        const rz = dx * sa + dz * ca;
        const x = clamp(origin.x + rx * tt, -130, 130);
        const z = clamp(origin.z + rz * tt, -130, 130);
        if (Math.hypot(x - origin.x, z - origin.z) < BOSS_MIN_DIST) continue;
        if (this.world.hasGround(x, z) && this.world.isFreeSpot(x, z, radius, 3.5)) {
          let tooClose = false;
          for (const b of this.bosses) {
            if (!b.alive) continue;
            if (Math.hypot(b.group.position.x - x, b.group.position.z - z) < b.radius + radius + 1) { tooClose = true; break; }
          }
          if (!tooClose) return { x, z };
        }
      }
    }
    // 최후 폴백: 정면 최소 거리 이상 보장
    const fx = clamp(origin.x + dx * (BOSS_MIN_DIST + 3.5), -130, 130);
    const fz = clamp(origin.z + dz * (BOSS_MIN_DIST + 3.5), -130, 130);
    return { x: fx, z: fz };
  }

  /** 소환 위치가 지면·자유 공간이며 다른 보스와 겹치지 않는지 확인하고, 막히면 근처로 밀어 찾음 */
  _findFreeSpotNear(x, z, radius) {
    const test = (tx, tz) => {
      tx = clamp(tx, -130, 130); tz = clamp(tz, -130, 130);
      if (!this.world.hasGround(tx, tz)) return null;
      if (!this.world.isFreeSpot(tx, tz, radius, 3.5)) return null;
      for (const b of this.bosses) {
        if (!b.alive || b.dying) continue;
        if (Math.hypot(b.group.position.x - tx, b.group.position.z - tz) < b.radius + radius + 0.8) return null;
      }
      return { x: tx, z: tz };
    };
    let p = test(x, z);
    if (p) return p;
    for (let ring = 1; ring <= 5; ring++) {
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        p = test(x + Math.cos(a) * ring * radius * 1.5, z + Math.sin(a) * ring * radius * 1.5);
        if (p) return p;
      }
    }
    return { x: clamp(x, -130, 130), z: clamp(z, -130, 130) };
  }

  /**
   * v3 — 보스 소환. count(1·3·5·10) 마리를 바라보는 지점 기준 원형/부채꼴 대형으로 간격을 벌려 소환.
   * @returns count===1 이면 Boss, 여러 마리면 Boss[] (실패 시 null / [])
   */
  spawn(typeId, origin, dir, count = 1) {
    const type = BOSS_TYPES[typeId];
    if (!type) return count === 1 ? null : [];
    const want = Math.max(1, Math.min(40, Math.floor(Number(count) || 1)));
    const base = this.computeSpawnPoint(origin, dir, type.radius + 0.4);

    // 정면 방향(수평)과 오른쪽 벡터
    let fx = dir.x, fz = dir.z;
    let fl = Math.hypot(fx, fz);
    if (fl < 1e-4) { fx = 0; fz = -1; fl = 1; }
    fx /= fl; fz /= fl;
    const rx = fz, rz = -fx; // 오른쪽 = 정면을 시계방향으로 90° 회전

    const spacing = type.radius * 2 + 2.8;
    const offs = formationOffsets(want, spacing);
    const made = [];
    for (let i = 0; i < offs.length; i++) {
      // 최대 동시 수 제한 — 넘치면 가장 오래된 보스부터 정리
      while (this.bosses.length >= BOSS_MAX_COUNT) this.removeBoss(this.bosses[0], true);
      const o = offs[i];
      let tx = base.x + rx * o.fx + fx * o.fz;
      let tz = base.z + rz * o.fx + fz * o.fz;
      // v4 — 대형 소환에서도 플레이어 최소 거리(BOSS_MIN_DIST) 이상 유지
      const odx = tx - origin.x, odz = tz - origin.z;
      const od = Math.hypot(odx, odz);
      if (od < BOSS_MIN_DIST + 0.8) {
        const push = (BOSS_MIN_DIST + 0.8) - od;
        tx += fx * push; tz += fz * push;
      }
      const pt = this._findFreeSpotNear(tx, tz, type.radius + 0.4);
      // _findFreeSpotNear 폴백도 최소 거리 보장
      if (Math.hypot(pt.x - origin.x, pt.z - origin.z) < BOSS_MIN_DIST) {
        pt.x = clamp(origin.x + fx * (BOSS_MIN_DIST + 1), -130, 130);
        pt.z = clamp(origin.z + fz * (BOSS_MIN_DIST + 1), -130, 130);
      }
      const boss = new Boss(typeId, pt.x, pt.z, this);
      boss.id = ++this._idSeq;
      this.bosses.push(boss);
      made.push(boss);

      // 소환 포탈 연출 (마릿수가 많을수록 소폭 축소)
      const fxScale = want > 1 ? 0.8 : 1;
      this.destruction.spawnRing({ x: pt.x, y: 0.12, z: pt.z }, 0.6, type.radius * 3.6 * fxScale, type.color, 0.85, 0.95);
      this.destruction.spawnRing({ x: pt.x, y: 0.3, z: pt.z }, 0.4, type.radius * 2.4 * fxScale, 0xffffff, 0.6, 0.6);
      this.destruction.spawnFlash({ x: pt.x, y: 1.6, z: pt.z }, 0.6, type.radius * 2.2 * fxScale, type.color, 0.45, 0.85);
      const nDust = want > 1 ? 10 : 22, nGlow = want > 1 ? 8 : 18;
      for (let k = 0; k < nDust; k++) {
        const a = Math.random() * Math.PI * 2;
        this.destruction.spawnDust(pt.x + Math.cos(a) * rand(0.5, 3), rand(0.3, 2.5), pt.z + Math.sin(a) * rand(0.5, 3), {
          color: 0x2b2333, life: rand(0.8, 1.8), size0: 1.4, size1: rand(4, 7), alpha: 0.62,
          vx: Math.cos(a) * rand(1, 4), vy: rand(0.5, 2.2), vz: Math.sin(a) * rand(1, 4)
        });
      }
      for (let k = 0; k < nGlow; k++) {
        const a = Math.random() * Math.PI * 2;
        this.destruction.spawnGlow(pt.x + Math.cos(a) * rand(0.3, 2), rand(0.3, 3), pt.z + Math.sin(a) * rand(0.3, 2), {
          color: type.color, vx: Math.cos(a) * rand(1, 4), vy: rand(1, 6), vz: Math.sin(a) * rand(1, 4),
          life: rand(0.4, 1.0), size0: rand(0.4, 1.0), size1: 0.04, alpha: 0.95, drag: 1.5, gravity: 1
        });
      }
    }
    if (this.audio) this.audio.portal();
    this.player.addShake(0.3);
    this._emitChange();
    return want === 1 ? made[0] : made;
  }

  removeBoss(boss, silent = false) {
    const idx = this.bosses.indexOf(boss);
    if (idx === -1) return;
    this.bosses.splice(idx, 1);
    if (!silent) {
      const p = boss.group.position;
      this.destruction.spawnRing({ x: p.x, y: 0.12, z: p.z }, 0.8, boss.type.radius * 3, boss.type.color, 0.6, 0.8);
      this.destruction.spawnFlash({ x: p.x, y: 1.5, z: p.z }, 0.5, boss.type.radius * 2, boss.type.color, 0.3, 0.8);
      for (let i = 0; i < 16; i++) {
        const a = Math.random() * Math.PI * 2;
        this.destruction.spawnDust(p.x + Math.cos(a) * rand(0.5, 2.5), rand(0.4, 3), p.z + Math.sin(a) * rand(0.5, 2.5), {
          color: 0x2b2333, life: rand(0.7, 1.5), size0: 1.4, size1: rand(3.5, 6), alpha: 0.55, vy: rand(0.4, 2)
        });
      }
      if (this.audio) this.audio.portal();
    }
    // 이 보스의 투사체 제거
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      if (this.projectiles[i].owner === boss) this._removeProjectile(i);
    }
    boss.dispose();
    this._emitChange();
  }

  removeAll() {
    for (let i = this.bosses.length - 1; i >= 0; i--) this.removeBoss(this.bosses[i], true);
    for (let i = this.projectiles.length - 1; i >= 0; i--) this._removeProjectile(i);
    this._emitChange();
  }

  count() { return this.bosses.length; }

  getBossesInSphere(center, radius) {
    const out = [];
    for (const b of this.bosses) {
      if (!b.alive || b.dying) continue;
      const d = Math.hypot(b.group.position.x - center.x, b.group.position.z - center.z);
      if (d <= radius + b.radius) out.push(b);
    }
    return out;
  }

  /** destruction.onHitBosses — 기술 범위/선분에 닿은 보스 타격 */
  applyHit(center, radius, info = {}) {
    if (!this.bosses.length) return 0;
    const force = info.force ?? 12;
    let hits = 0;
    for (const b of this.bosses.slice()) {
      if (!b.alive || b.dying) continue;
      const bx = b.group.position.x;
      const by = b.body.position.y + b.chestY;
      const bz = b.group.position.z;
      let hx = center.x, hy = center.y, hz = center.z;
      let hit = false;
      const seg = info.segment;
      if (seg) {
        if (seg.p1) {
          const dx = seg.p1.x - seg.p0.x, dy = seg.p1.y - seg.p0.y, dz = seg.p1.z - seg.p0.z;
          const len2 = dx * dx + dy * dy + dz * dz || 1;
          const t = clamp(((bx - seg.p0.x) * dx + (by - seg.p0.y) * dy + (bz - seg.p0.z) * dz) / len2, 0, 1);
          hx = seg.p0.x + dx * t; hy = seg.p0.y + dy * t; hz = seg.p0.z + dz * t;
          const d = Math.hypot(bx - hx, by - hy, bz - hz);
          hit = d <= (seg.radius ?? radius) + b.radius;
        } else {
          const dir = seg.dir;
          const t = clamp((bx - seg.p0.x) * dir.x + (by - seg.p0.y) * dir.y + (bz - seg.p0.z) * dir.z, 0, seg.length);
          hx = seg.p0.x + dir.x * t; hy = seg.p0.y + dir.y * t; hz = seg.p0.z + dir.z * t;
          const d = Math.hypot(bx - hx, by - hy, bz - hz);
          hit = d <= (seg.radius) + b.radius;
        }
      } else {
        const d2 = Math.hypot(bx - center.x, bz - center.z);
        hit = d2 <= radius + b.radius;
      }
      if (!hit) continue;
      hits++;
      b.applyHit({ ...info, fromX: hx, fromZ: hz, force });
      if (b.dying) continue; // 완전 소멸 연출은 die() 가 처리
      // 타격 이펙트
      if (info.kind !== 'void') {
        this.destruction.spawnFlash({ x: bx, y: by, z: bz }, 0.5, 2.6, b.type.color, 0.22, 0.85);
        this.destruction.spawnRing({ x: bx, y: 0.12, z: bz }, 0.6, b.radius * 2.2, b.type.color, 0.45, 0.75);
        for (let i = 0; i < 10; i++) {
          this.destruction.spawnGlow(bx + rand(-1.5, 1.5), by + rand(-1.5, 1.5), bz + rand(-1.5, 1.5), {
            color: i % 2 ? 0xffffff : b.type.color, vx: rand(-6, 6), vy: rand(0, 7), vz: rand(-6, 6),
            life: rand(0.3, 0.7), size0: rand(0.4, 0.9), size1: 0.04, alpha: 0.95, drag: 2, gravity: 1
          });
        }
        if (this.audio) this.audio.hit(force >= 18 ? 0.9 : 0.45);
      } else {
        // 정보 과부하 연출
        this.destruction.spawnRing({ x: bx, y: by, z: bz }, 0.4, b.radius * 2.4, 0x9a7bff, 0.7, 0.85);
        for (let i = 0; i < 8; i++) {
          this.destruction.spawnGlow(bx + rand(-1, 1), by + rand(-1.5, 1.5), bz + rand(-1, 1), {
            color: 0xbfa4ff, vx: rand(-1, 1), vy: rand(0.5, 2.5), vz: rand(-1, 1), life: rand(0.5, 1.2), size0: rand(0.4, 0.9), size1: 0.03, alpha: 0.9, drag: 0.6, gravity: 0
          });
        }
      }
    }
    return hits;
  }

  /** 보스 공격 → 플레이어 (무하한 활성 시 무효화) */
  hitPlayer(nx, nz, power, fromPos) {
    const tech = this.techniquesRef ? this.techniquesRef.current : null;
    const px = this.player.pos.x, pz = this.player.pos.z;
    if (tech && tech.infinityActive) {
      // 무하한이 막아냄
      if (this.audio) this.audio.deflect();
      const eyeY = this.player.pos.y + 1.2;
      this.destruction.spawnRing({ x: px, y: eyeY, z: pz }, 0.6, 4.2, 0x6fd8ff, 0.45, 0.85);
      this.destruction.spawnFlash({ x: px, y: eyeY, z: pz }, 0.4, 2.2, 0xc9f1ff, 0.2, 0.75);
      for (let i = 0; i < 12; i++) {
        const a = Math.random() * Math.PI * 2;
        this.destruction.spawnGlow(px - nx * 0.8 + Math.cos(a), eyeY + rand(-0.8, 0.8), pz - nz * 0.8 + Math.sin(a), {
          color: 0x9ee7ff, vx: -nx * rand(3, 9) + rand(-2, 2), vy: rand(-1, 3), vz: -nz * rand(3, 9) + rand(-2, 2),
          life: rand(0.25, 0.6), size0: rand(0.4, 0.8), size1: 0.04, alpha: 0.95, drag: 2, gravity: 0
        });
      }
      this.player.addShake(0.15);
      return false;
    }
    this.player.applyImpulse(nx, nz, power);
    this.destruction.spawnFlash({ x: px, y: this.player.pos.y + 1.2, z: pz }, 0.4, 2.0, 0xff8a7a, 0.22, 0.8);
    if (this.audio) this.audio.boom(0.45, { f0: 110, f1: 45, dur: 0.5, noiseF0: 800, noiseF1: 120 });
    return true;
  }

  /* ------------------------- 투사체 ------------------------- */
  fireProjectile(owner, x, y, z, vx, vy, vz, cfg) {
    const mesh = new THREE.Mesh(this.projGeo, this._projMat(cfg.color));
    mesh.scale.setScalar(cfg.size);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 6;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.projectiles.push({
      mesh, owner, x, y, z, vx, vy, vz,
      size: cfg.size, push: cfg.push, color: cfg.color,
      life: 5.5, friendly: false, t: 0
    });
  }

  _removeProjectile(i) {
    const p = this.projectiles[i];
    if (!p) return;
    this.scene.remove(p.mesh);
    this.projectiles.splice(i, 1);
  }

  _projectileImpactFx(p) {
    this.destruction.spawnFlash({ x: p.x, y: p.y, z: p.z }, 0.4, 2.4, p.color, 0.25, 0.85);
    this.destruction.spawnRing({ x: p.x, y: Math.max(0.15, p.y - 0.4), z: p.z }, 0.4, 2.6, p.color, 0.4, 0.7);
    for (let i = 0; i < 8; i++) {
      this.destruction.spawnGlow(p.x, p.y, p.z, {
        color: i % 2 ? 0xffffff : p.color, vx: rand(-5, 5), vy: rand(-1, 5), vz: rand(-5, 5),
        life: rand(0.25, 0.6), size0: rand(0.35, 0.8), size1: 0.03, alpha: 0.95, drag: 2, gravity: 1
      });
    }
  }

  _updateProjectiles(dt) {
    const tech = this.techniquesRef ? this.techniquesRef.current : null;
    const player = this.player;
    const pex = player.pos.x, pey = player.pos.y + 1.15, pez = player.pos.z;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.t += dt;
      p.life -= dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);
      p.mesh.scale.setScalar(p.size * (1 + Math.sin(p.t * 18) * 0.12));
      // 꼬리
      if (Math.random() < 0.7) {
        this.destruction.spawnGlow(p.x, p.y, p.z, { color: p.color, vx: rand(-0.5, 0.5), vy: rand(-0.5, 0.5), vz: rand(-0.5, 0.5), life: 0.3, size0: p.size * 0.9, size1: 0.03, alpha: 0.8, drag: 1, gravity: 0 });
      }

      // 1) 플레이어 충돌
      const dp = Math.hypot(p.x - pex, p.y - pey, p.z - pez);
      if (dp < 1.25 + p.size) {
        if (!p.friendly) {
          if (tech && tech.infinityActive) {
            // 무하한: 튕겨냄
            p.friendly = true;
            const sp = Math.hypot(p.vx, p.vy, p.vz) || 1;
            // 발사한 보스 쪽으로 되돌림
            if (p.owner && p.owner.alive) {
              const ox = p.owner.group.position.x - p.x;
              const oy = (p.owner.body.position.y + p.owner.chestY) - p.y;
              const oz = p.owner.group.position.z - p.z;
              const ol = Math.hypot(ox, oy, oz) || 1;
              p.vx = (ox / ol) * sp; p.vy = (oy / ol) * sp; p.vz = (oz / ol) * sp;
            } else {
              p.vx = -p.vx; p.vy = -p.vy; p.vz = -p.vz;
            }
            p.life = 3.5;
            if (this.audio) this.audio.deflect();
            this.destruction.spawnRing({ x: pex, y: pey, z: pez }, 0.5, 3.8, 0x6fd8ff, 0.4, 0.85);
            this.destruction.spawnFlash({ x: pex, y: pey, z: pez }, 0.4, 1.8, 0xc9f1ff, 0.18, 0.8);
            player.addShake(0.15);
            continue;
          }
          // 피격 → 넉백 + 화면 흔들림
          const dx = p.vx, dz = p.vz;
          this.hitPlayer(dx, dz, p.push, p);
          this._projectileImpactFx(p);
          this._removeProjectile(i);
          continue;
        } else {
          // 아군이 된 투사체는 플레이어를 통과
        }
      }

      // 2) 아군 투사체 → 발사한 보스 타격
      if (p.friendly && p.owner && p.owner.alive) {
        const o = p.owner;
        const d2 = Math.hypot(p.x - o.group.position.x, p.z - o.group.position.z);
        if (d2 < o.radius + p.size + 0.6) {
          o.applyHit({ kind: 'reflect', force: 20, fromX: p.x - p.vx, fromZ: p.z - p.vz });
          this.destruction.spawnFlash({ x: p.x, y: p.y, z: p.z }, 0.5, 3, o.type.color, 0.25, 0.9);
          this._projectileImpactFx(p);
          this._removeProjectile(i);
          continue;
        }
      }

      // 3) 지면/구조물 충돌
      const hitGround = p.y <= 0.2;
      const hitStruct = !hitGround && !this.world.isFreeSpot(p.x, p.z, 0.25, p.y);
      if (hitGround || hitStruct) {
        this._projectileImpactFx(p);
        this._removeProjectile(i);
        continue;
      }
      if (p.life <= 0) { this._removeProjectile(i); continue; }
    }
  }

  update(dt, playerPos) {
    for (const b of this.bosses) b.update(dt, playerPos, this.player);
    this._updateProjectiles(dt);
  }

  reset() {
    this.removeAll();
  }
}
