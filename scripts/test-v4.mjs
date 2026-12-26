#!/usr/bin/env node
/*
 * JUJUTSU: AWAKENING v4.1.0 — 단위 검사 (npm test)
 * ------------------------------------------------------------------
 *  1) 레이캐스트 수학 · 주령 소멸 판정 (v3 유지)
 *  2) 고죠 5기술: 무하한 v3 유지 + v4.1 실영상 4종(IMG_3680~3683) 보정
 *       혁=검지 세움→정면 전진 찌름 · 창=편 손바닥→주먹 쥐기 · 허식 자=양손 벌림→모음→정면 발사
 *       무량공처=검지·중지 교차 0.35초 유지 (+ v3 엄지·중지 교차 호환)
 *  3) 스쿠나 5대 영상 수인 — 해·팔·공간참(V자 만들고 긋기)·개(관대한 2손)·복마어주자(A-프레임) 각 3회 이상 연속 발동
 *     + 회귀 1: 복마어주자 A-프레임 유지 → 발동 → 양손 벌리며 풀기 → 개(開) 발동 0회
 *     + 회귀 2: V자 스와이프 3회 연속 발동 + V 없이 붙인 2지 스와이프는 V 조건 미달
 *  4) 모든 공격 기술 정중앙 발사 (방향 왜곡 0 · 손 스와이프는 roll 전용)
 *  5) 개(開 · 푸가) 발사 → 거대 불기둥 폭발 통합 테스트
 *  6) 영역전개(무량공처·복마어주자) 12.0초 자동 종료 + 조기 해제(버튼·수인 재시전)
 *  7) 무한 사거리 (130m+ 원거리 명중 · 지면/건물 충돌 종료 · 1000m 우주 이탈 회수)
 *  8) 3D 자유 비행 (1.5m~48m · Pitch 포함 · 지붕 위 통과 · 도시 경계 ±65m)
 *  9) 주령/보스 가시성 (몸체 메시 · visible · frustumCulled=false · FrontSide · y>=0 · 정면 시야 · minDist>=6.5m)
 * 10) rawDt 쿨다운/잔상 정상 소멸 (슬로모션/히트스톱 중에도 고착 없음 · 3회 연속 발동)
 * 11) 구조 검사 (sw.js ja-v4.0.0 · package 4.0.0 · README v4 · UI 버튼)
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as THREE from '../js/vendor/three.js';
import { rayAABB, raySphere, pickNearest } from '../js/engine/raycast.js';
import { createBossCombatState, applyBossHit, BOSS_MAX_HP } from '../js/engine/combat.js';
import { classifyHand, GestureEngine, GESTURE_TUNING, isTentHand, isFugaAnchor } from '../js/engine/handTracking.js';
import { CHARACTERS, GESTURE_LIBRARY, getTechnique, getCharacter, DEFAULT_SETTINGS } from '../js/config/characters.js';
import {
  CastGate, GLOBAL_TECH_DELAY, DOMAIN_DURATION, MAX_RANGE, TECH_COOLDOWN_SEC, TechniqueSystem
} from '../js/engine/techniques.js';
import { LIGHTING_PRESETS } from '../js/engine/renderer.js';
import { BossManager, formationOffsets, BOSS_MAX_COUNT, BOSS_MIN_DIST, BOSS_SPAWN_RANGE, BOSS_TYPES } from '../js/engine/boss.js';
import { CITY_HALF, CITY_BOUNDS, FLIGHT_LIMITS, Player } from '../js/engine/player.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; }
  else { fail++; console.error('  ✗ ' + msg); }
}
function section(t) { console.log('\n■ ' + t); }
function near(a, b, eps = 1e-4) { return Math.abs(a - b) <= eps; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ================================================================== */
/* 1. 레이캐스트 — 사거리 무제한 판정                                     */
/* ================================================================== */
section('1. 레이캐스트 (무제한 사거리 판정)');
{
  const t = rayAABB(0, 2, 0, 0, 0, 1, -5, 0, 50, 5, 10, 56);
  ok(near(t, 50), `rayAABB 정면 충돌 t=50 (실제 ${t})`);
  ok(rayAABB(20, 2, 0, 0, 0, 1, -5, 0, 50, 5, 10, 56) === -1, 'rayAABB 미스 → -1');
  const ts = raySphere(0, 2, 0, 0, 0, 1, 0, 2, 100, 3);
  ok(near(ts, 97), `raySphere t=97 (실제 ${ts})`);
  const best = pickNearest([{ t: 800 }, { t: 42 }, { t: 2000 }], 1000);
  ok(best && best.t === 42, 'pickNearest: 가장 가까운 충돌 지점 선택');
  ok(pickNearest([{ t: 1300 }], 1000) === null, 'pickNearest: 1,000m 밖(우주)은 회수 대상 → null');
  ok(MAX_RANGE === 1000, `MAX_RANGE === 1000 (실제 ${MAX_RANGE})`);
  const s = createBossCombatState();
  ok(s.maxHp === BOSS_MAX_HP, '주령 내부 수치 생성');
  const r1 = applyBossHit(s, { kind: 'cut', force: 14 });
  ok(!r1.dead && s.hp > 0 && s.hp < BOSS_MAX_HP, `해 1회: 생존 (hp ${s.hp.toFixed(1)})`);
  for (const [kind, force] of [['void', 0], ['shrine', 16], ['purple', 22], ['fireball', 30], ['blast', 34]]) {
    const st = createBossCombatState();
    const r = applyBossHit(st, { kind, force });
    ok(r.dead && r.lethal, `${kind}(force ${force}) → 즉시 완전 소멸 판정`);
  }
}

/* ================================================================== */
/* 2~3. 수인 상태머신 — 합성 21관절 랜드마크                              */
/* ================================================================== */
section('2. 수인 상태머신 — 고죠 v3 유지 + v4.1 실영상 4종 · 스쿠나 5대 수인(v4.1 V자 공간참)');

const FINGER = {
  index: { mcp: [5, -0.035, 0.70], pip: [6, -0.035, 0.64], dip: [7, -0.035, 0.58], tip: [8, -0.035, 0.51], curlTip: [8, -0.035, 0.66] },
  middle: { mcp: [9, 0.0, 0.69], pip: [10, 0.0, 0.62], dip: [11, 0.0, 0.55], tip: [12, 0.0, 0.47], curlTip: [12, 0.0, 0.65] },
  ring: { mcp: [13, 0.035, 0.70], pip: [14, 0.035, 0.64], dip: [15, 0.035, 0.58], tip: [16, 0.035, 0.50], curlTip: [16, 0.035, 0.65] },
  pinky: { mcp: [17, 0.065, 0.72], pip: [18, 0.065, 0.66], dip: [19, 0.065, 0.60], tip: [20, 0.065, 0.53], curlTip: [20, 0.065, 0.67] }
};

function makeHand({ cx = 0.5, fingers = { index: true, middle: true, ring: true, pinky: true }, thumbExt = true, scale = 1, shift = [0, 0], override = {}, handedness = 'Right' } = {}) {
  const W = [cx, 0.82];
  const lm = new Array(21);
  const set = (i, x, y) => { lm[i] = { x: W[0] + (x - cx) * scale + shift[0], y: W[1] + (y - 0.82) * scale + shift[1], z: 0 }; };
  set(0, W[0], 0.82);
  for (const key of ['index', 'middle', 'ring', 'pinky']) {
    const f = FINGER[key];
    const ext = fingers[key] !== false;
    set(f.mcp[0], cx + f.mcp[1], f.mcp[2]);
    set(f.pip[0], cx + f.pip[1], f.pip[2]);
    set(f.dip[0], cx + f.dip[1], ext ? f.dip[2] : f.dip[2] - 0.01);
    const tip = ext ? f.tip : f.curlTip;
    set(tip[0], cx + tip[1], tip[2]);
  }
  if (thumbExt) {
    set(1, cx - 0.03, 0.80); set(2, cx - 0.06, 0.77); set(3, cx - 0.09, 0.74); set(4, cx - 0.12, 0.71);
  } else {
    set(1, cx - 0.02, 0.80); set(2, cx - 0.04, 0.76); set(3, cx - 0.05, 0.74); set(4, cx - 0.05, 0.72);
  }
  for (const [k, v] of Object.entries(override)) {
    const i = Number(k);
    lm[i] = { x: W[0] + (v[0] - cx) * scale + shift[0], y: W[1] + (v[1] - 0.82) * scale + shift[1], z: 0 };
  }
  const info = classifyHand(lm, 1.333);
  info.handedness = handedness;
  return info;
}

function frames(engine, handListFn, times) {
  const all = [];
  for (const t of times) {
    const hs = (typeof handListFn === 'function' ? handListFn(t) : handListFn).map((h) => makeHand(h));
    const ev = engine.update(hs, t);
    all.push(...ev.map((e) => ({ ...e, t })));
  }
  return all;
}
let clock = 1000;
const DT = 45;
const nextT = (n = 1, dt = DT) => Array.from({ length: n }, () => (clock += dt));
const ids = (ev) => [...new Set(ev.map((e) => e.techId))].sort();
const cnt = (ev, id) => ev.filter((e) => e.techId === id).length;

/* ---- 포즈 프리셋 ---- */
const OPEN = { fingers: { index: true, middle: true, ring: true, pinky: true }, thumbExt: true };
const FIST = { fingers: { index: false, middle: false, ring: false, pinky: false }, thumbExt: false };
const POINT = { fingers: { index: true, middle: false, ring: false, pinky: false }, thumbExt: false };
const THREE_H = { fingers: { index: true, middle: true, ring: false, pinky: false }, thumbExt: true };
const TWO = { fingers: { index: true, middle: true, ring: false, pinky: false }, thumbExt: false };
const MR = { fingers: { index: false, middle: true, ring: true, pinky: false }, thumbExt: false };
const PINCH = {
  fingers: { index: true, middle: false, ring: false, pinky: false }, thumbExt: false,
  override: { 2: [0.45, 0.77], 3: [0.44, 0.75], 4: [0.455, 0.735], 10: [0.5, 0.62], 11: [0.49, 0.66], 12: [0.462, 0.734] }
};
const TWIST = {
  fingers: { index: false, middle: false, ring: false, pinky: false }, thumbExt: false,
  override: { 2: [0.53, 0.76], 3: [0.49, 0.74], 4: [0.45, 0.72], 10: [0.5, 0.62], 11: [0.49, 0.68], 12: [0.48, 0.74] }
};
const TWO_OPEN = [{ ...OPEN, cx: 0.42, handedness: 'Left' }, { ...OPEN, cx: 0.58, handedness: 'Right' }];

/* A-프레임 삼각형 텐트 손 (중지·약지 윗손끝이 중앙에서 맞닿고 손목은 넓게 벌어짐) */
function aframeHand(side, cx) {
  const ov = side === 'L'
    ? { 10: [0.462, 0.62], 11: [0.482, 0.55], 12: [0.496, 0.47], 14: [0.468, 0.64], 15: [0.486, 0.58], 16: [0.499, 0.50] }
    : { 10: [0.538, 0.62], 11: [0.518, 0.55], 12: [0.504, 0.47], 14: [0.532, 0.64], 15: [0.514, 0.58], 16: [0.501, 0.50] };
  return { ...MR, cx, handedness: side === 'L' ? 'Left' : 'Right', override: ov };
}
const AFRAME = [aframeHand('L', 0.42), aframeHand('R', 0.58)];

/* v4.1 공간참 V자(브이): 검지·중지 확장 + 약지·소지·엄지 접힘 + 끝 간격이 뚜렷하게 벌어진 V (vSpread ≈ 1.05) */
const V_REL = { 6: [0.455, 0.64], 7: [0.444, 0.58], 8: [0.434, 0.52], 10: [0.512, 0.62], 11: [0.522, 0.555], 12: [0.533, 0.485] };
function vOverride(cx) {
  const dx = cx - 0.5, o = {};
  for (const [k, v] of Object.entries(V_REL)) o[k] = [v[0] + dx, v[1]];
  return o;
}
const V_SIGN = { fingers: { index: true, middle: true, ring: false, pinky: false }, thumbExt: false };
// V_SIGN 손을 cx 위치에 만드는 스펙 ({...V_SIGN, cx, override: vOverride(cx)})

/* v4.1 고죠 무량공처: 검지·중지 교차(Crossed fingers) — 끝 겹침 0.18 / X축 순서 반전 */
const CROSSED = {
  fingers: { index: true, middle: true, ring: false, pinky: false }, thumbExt: false,
  override: { 6: [0.48, 0.64], 7: [0.495, 0.585], 8: [0.512, 0.53], 10: [0.498, 0.62], 11: [0.496, 0.56], 12: [0.498, 0.545] }
};

/* ---- ② 고죠 v3 유지 ---- */
{
  // 무하한
  let e = new GestureEngine('gojo');
  let ev = frames(e, TWO_OPEN, nextT(6));
  ok(!ev.some((x) => x.techId === 'infinity'), '고죠 무하한: 0.35초 전에는 발동 안 함');
  ev = frames(e, TWO_OPEN, nextT(3));
  ok(cnt(ev, 'infinity') === 1, '고죠 무하한: 양손 활짝 0.35초 유지 → 1회 발동');
  e = new GestureEngine('gojo');
  ev = frames(e, [OPEN], nextT(12));
  ok(!ev.some((x) => x.techId === 'infinity'), '고죠 무하한: 한 손만 펴면 발동 안 함');

  // 창
  e = new GestureEngine('gojo');
  frames(e, [OPEN], nextT(2));
  ev = frames(e, [FIST], nextT(1));
  ok(ev.some((x) => x.techId === 'blue'), '고죠 창: 편 손 → 주먹 전환 순간 발동');
  const half = { fingers: { index: true, middle: true, ring: true, pinky: false }, thumbExt: false };
  frames(e, [], nextT(2)); frames(e, [half], nextT(3));
  ev = frames(e, [FIST], nextT(1));
  ok(!ev.some((x) => x.techId === 'blue'), '고죠 창: 어중간한 손 → 주먹은 발동 안 함');

  // 혁
  e = new GestureEngine('gojo');
  frames(e, [POINT], nextT(6));
  ok(e.label.includes('조준: 혁'), `고죠 혁: READY 문구 (실제: ${e.label})`);
  let slowEv = [];
  for (let i = 1; i <= 10; i++) slowEv.push(...frames(e, [{ ...POINT, scale: 1 + i * 0.01 }], nextT(1)));
  ok(!slowEv.some((x) => x.techId === 'red'), '고죠 혁: 느리게 다가가면 절대 발동 안 함');
  ev = frames(e, [{ ...POINT, scale: 1.32 }], nextT(1));
  ok(ev.some((x) => x.techId === 'red'), '고죠 혁: READY 후 급찌르기 → 발동');

  // 허식 자
  e = new GestureEngine('gojo');
  ev = frames(e, [PINCH], nextT(3));
  ok(!ev.some((x) => x.techId === 'purple') && e.label.includes('허식 자'), '고죠 허식 자: 핀치 유지 중 준비 문구');
  frames(e, [THREE_H], nextT(7));
  ev = frames(e, [OPEN], nextT(1));
  ok(!ev.some((x) => x.techId === 'purple'), '고죠 허식 자: 0.25초 지나면 발동 안 함');
  frames(e, [], nextT(2));
  frames(e, [PINCH], nextT(3));
  ev = frames(e, [THREE_H], nextT(1));
  ok(ev.some((x) => x.techId === 'purple'), '고죠 허식 자: 핀치 → 0.25초 안 스냅 → 발동');

  // 무량공처
  e = new GestureEngine('gojo');
  ev = frames(e, [TWIST], nextT(9));
  ok(!ev.some((x) => x.techId === 'void'), '고죠 무량공처: 0.45초 전에는 발동 안 함');
  ev = frames(e, [TWIST], nextT(2));
  ok(ev.some((x) => x.techId === 'void') && !ev.some((x) => x.techId === 'purple'), '고죠 무량공처: 0.45초 유지 → 발동 (허식 자 오발 없음)');
}

/* ---- ④ 고죠 실영상 4종 (IMG_3680~3683) v4.1 보정 — 합성 21관절 회귀 ---- */
{
  /* ── 혁(赫 / Red · IMG_3680): 검지 1개 세움 → 카메라 정면으로 콕 찌르듯 전진(손 크기 1.24x↑ / 0.45초) · 반복 ── */
  const e = new GestureEngine('gojo');
  let all = [];
  for (let round = 0; round < 3; round++) {
    all.push(...frames(e, [{ ...POINT, scale: 1.0 }], nextT(4)));   // 검지 세움 유지(180ms)
    all.push(...frames(e, [{ ...POINT, scale: 1.30 }], nextT(1)));  // 정면 전진 찌름 (palmScale 1.30x)
    all.push(...frames(e, [{ ...POINT, scale: 1.0 }], nextT(9)));   // 되돌림 + 0.38초 쿨다운 경과(405ms)
  }
  ok(cnt(all, 'red') === 3, `고죠 혁(IMG_3680): 검지 세움→정면 전진 찌름 3회 연속 발동 (실제 ${cnt(all, 'red')}회)`);
  ok(all.filter((x) => x.techId === 'red').every((x) => x.opts && x.opts.mode === 'thrust'), '고죠 혁: 전진 찌름(thrust) 판정');
  // 가만히 세운 검지만으로는 발동 안 함 (기존 단순 삿대질 오발 방지 유지)
  const eStill = new GestureEngine('gojo');
  const stillRed = frames(eStill, [{ ...POINT, scale: 1.0 }], nextT(20));
  ok(!stillRed.some((x) => x.techId === 'red'), '고죠 혁: 가만히 세운 검지만으로는 발동 안 함');
  ok(!stillRed.some((x) => x.techId === 'blue' || x.techId === 'purple' || x.techId === 'void'), '고죠 혁: 검지 자세에서 다른 기술 오발 없음');
  // 완만한 크기 증가(1.0→1.10 / 0.45초)로는 발동 안 함
  const eSlow = new GestureEngine('gojo');
  let slowRed = [];
  slowRed.push(...frames(eSlow, [{ ...POINT, scale: 1.0 }], nextT(4)));
  for (let i = 1; i <= 10; i++) slowRed.push(...frames(eSlow, [{ ...POINT, scale: 1 + i * 0.01 }], nextT(1)));
  ok(!slowRed.some((x) => x.techId === 'red'), '고죠 혁: 0.45초 동안 완만한 증가(1.10x)로는 발동 안 함');
  slowRed.push(...frames(eSlow, [{ ...POINT, scale: 1.30 }], nextT(1)));
  ok(slowRed.some((x) => x.techId === 'red'), '고죠 혁: 0.45초 창 안 1.24x 이상 급증 → 발동');

  /* ── 창(蒼 / Blue · IMG_3681): 편 손바닥(open) → 주먹으로 꽉 움켜쥐기(fist) (0.45초 이내) · 반복 ── */
  const eb = new GestureEngine('gojo');
  let blueAll = [];
  for (let round = 0; round < 3; round++) {
    blueAll.push(...frames(eb, [OPEN], nextT(2)));   // 편 손바닥
    blueAll.push(...frames(eb, [FIST], nextT(1)));   // 주먹으로 움켜쥐기 → 즉시 발동
    blueAll.push(...frames(eb, [FIST], nextT(9)));   // 0.38초 쿨다운 경과(405ms)
  }
  ok(cnt(blueAll, 'blue') === 3, `고죠 창(IMG_3681): 편 손바닥→주먹 쥐기 3회 연속 발동 (실제 ${cnt(blueAll, 'blue')}회)`);
  ok(blueAll.filter((x) => x.techId === 'blue').every((x) => x.opts && x.opts.mode === 'clench'), '고죠 창: 주먹 쥐기(clench) 판정');
  ok(!blueAll.some((x) => x.techId === 'red' || x.techId === 'purple'), '고죠 창: 편 손바닥→주먹에서 다른 기술 오발 없음');
  // 편 손바닥을 0.45초 넘게 유지한 뒤 주먹은 발동 안 함 (전환 시간 초과)
  const eb2 = new GestureEngine('gojo');
  const lateBlue = [...frames(eb2, [OPEN], nextT(11)), ...frames(eb2, [FIST], nextT(1))];
  ok(!lateBlue.some((x) => x.techId === 'blue'), '고죠 창: 편 손바닥을 0.45초 넘게 유지한 뒤 주먹으로 쥐면 발동 안 함');

  /* ── 허식 자(茈 / Hollow Purple · IMG_3682): 양손 open 좌우 벌림 → 중앙으로 모음 → 한 손 정면 뻗어 발사 ── */
  const gatherHands = (aCx, bCx, scaleA = 1) => [
    { ...OPEN, cx: aCx, handedness: 'Left', scale: scaleA },
    { ...OPEN, cx: bCx, handedness: 'Right' }
  ];
  const ep = new GestureEngine('gojo');
  let purpleAll = [];
  purpleAll.push(...frames(ep, gatherHands(0.30, 0.70), nextT(2)));   // 양손 활짝 펴 좌우로 넓게 (wristDist 0.53 ≥ 0.25)
  purpleAll.push(...frames(ep, gatherHands(0.32, 0.68), nextT(1)));
  purpleAll.push(...frames(ep, gatherHands(0.35, 0.65), nextT(1)));
  purpleAll.push(...frames(ep, gatherHands(0.40, 0.60), nextT(1)));
  purpleAll.push(...frames(ep, gatherHands(0.42, 0.58), nextT(1)));   // wristDist 0.21 ≤ 0.22 → purpleReady
  ok(ep.label.includes('허식 자 준비 — 정면 발사!'), `고죠 허식 자(IMG_3682): 양손 모으기 → 준비 문구 (실제: ${ep.label})`);
  ok(cnt(purpleAll, 'purple') === 0, '고죠 허식 자: 양손을 모으기만 하면 아직 발사되지 않음 (2단계)');
  ok(!purpleAll.some((x) => x.techId === 'infinity'), '고죠 허식 자: 모으기 준비 중에는 무하한(양손 open)이 끼어들지 않음');
  purpleAll.push(...frames(ep, gatherHands(0.42, 0.58, 1.25), nextT(1))); // 한 손을 카메라 정면으로 뻗음 (1.25x)
  const purpleThrustEv = purpleAll.filter((x) => x.techId === 'purple');
  ok(purpleThrustEv.length === 1 && purpleThrustEv[0].opts && purpleThrustEv[0].opts.mode === 'thrust',
    `고죠 허식 자: 준비 후 한 손 정면 뻗기(palmScale 1.25x) → 발사 (실제 ${purpleThrustEv.length}회)`);

  // 합친 뒤 정면 유지 0.25초 → 발사 (combine 경로)
  const ep2 = new GestureEngine('gojo');
  let p2 = [];
  p2.push(...frames(ep2, gatherHands(0.30, 0.70), nextT(2)));
  p2.push(...frames(ep2, gatherHands(0.35, 0.65), nextT(1)));
  p2.push(...frames(ep2, gatherHands(0.42, 0.58), nextT(1)));   // purpleReady
  ok(ep2.label.includes('허식 자 준비 — 정면 발사!'), '고죠 허식 자: 합친 직후 준비 문구 유지');
  p2.push(...frames(ep2, gatherHands(0.42, 0.58), nextT(6)));   // 6프레임(270ms) ≥ 250ms 정면 유지
  const p2Ev = p2.filter((x) => x.techId === 'purple');
  ok(p2Ev.length === 1 && p2Ev[0].opts && p2Ev[0].opts.mode === 'combine', `고죠 허식 자: 합친 채 0.25초 정면 유지 → 발사 (실제 ${p2Ev.length}회)`);

  // 합친 손을 떼어 벌리며 한 손을 뻗음(release 경로) → 발사
  const ep2b = new GestureEngine('gojo');
  let p2b = [];
  p2b.push(...frames(ep2b, gatherHands(0.30, 0.70), nextT(2)));
  p2b.push(...frames(ep2b, gatherHands(0.35, 0.65), nextT(1)));
  p2b.push(...frames(ep2b, gatherHands(0.42, 0.58), nextT(1)));   // purpleReady (min wristDist 0.213)
  p2b.push(...frames(ep2b, gatherHands(0.40, 0.60), nextT(1)));   // 벌어짐 +0.053 (< 0.10)
  p2b.push(...frames(ep2b, gatherHands(0.37, 0.63), nextT(1)));   // 벌어짐 +0.133 (≥ 0.10) → release 발사
  const p2bEv = p2b.filter((x) => x.techId === 'purple');
  ok(p2bEv.length === 1 && p2bEv[0].opts && p2bEv[0].opts.mode === 'release', `고죠 허식 자: 합친 손을 떼어 벌리며 발사(release) → 발동 (실제 ${p2bEv.length}회)`);

  // 양손 벌리기만(모으기 없음)으로는 발동 안 함
  const ep3 = new GestureEngine('gojo');
  const wideEv = frames(ep3, gatherHands(0.30, 0.70), nextT(10));
  ok(!wideEv.some((x) => x.techId === 'purple'), '고죠 허식 자: 양손을 벌리기만(모으기 없음)으로는 발동 안 함');
  // purpleReady 는 3.0초 뒤 만료
  const ep4 = new GestureEngine('gojo');
  frames(ep4, gatherHands(0.30, 0.70), nextT(2));
  frames(ep4, gatherHands(0.35, 0.65), nextT(1));
  frames(ep4, gatherHands(0.42, 0.58), nextT(1));      // purpleReady
  ok(ep4.label.includes('허식 자 준비'), '고죠 허식 자: purpleReady 활성');
  frames(ep4, [], nextT(68));                           // 3.06초 경과 → 만료
  const expiredEv = frames(ep4, gatherHands(0.42, 0.58, 1.25), nextT(1));
  ok(!expiredEv.some((x) => x.techId === 'purple') && !ep4.label.includes('허식 자 준비'), '고죠 허식 자: purpleReady 는 3.0초 뒤 만료');

  /* ── 무량공처(無量空處 / Unlimited Void · IMG_3683): 검지·중지 교차(Crossed fingers) + 약지·소지·엄지 접힘 + 0.35초 유지 ── */
  const ev0 = new GestureEngine('gojo');
  let voidEv = [];
  voidEv.push(...frames(ev0, [CROSSED], nextT(8)));   // 7*45 = 315ms < 350ms
  ok(!voidEv.some((x) => x.techId === 'void'), '고죠 무량공처: 검지·중지 교차 0.35초 전에는 발동 안 함');
  voidEv.push(...frames(ev0, [CROSSED], nextT(1)));   // 360ms ≥ 350ms
  const voidC = voidEv.filter((x) => x.techId === 'void');
  ok(voidC.length === 1 && voidC[0].opts && voidC[0].opts.mode === 'crossed', `고죠 무량공처(IMG_3683): 검지·중지 교차 0.35초 유지 → 발동 (실제 ${voidC.length}회)`);
  ok(!voidEv.some((x) => x.techId === 'purple' || x.techId === 'red' || x.techId === 'blue'), '고죠 무량공처: 교차 자세에서 다른 기술 오발 없음');
  // 교차하지 않은 붙인 2지(vSpread 0.47)를 0.5초 넘게 유지해도 발동 안 함
  const ev1 = new GestureEngine('gojo');
  const twoHold = frames(ev1, [{ ...TWO, cx: 0.5 }], nextT(12));
  ok(!twoHold.some((x) => x.techId === 'void'), '고죠 무량공처: 교차하지 않은 붙인 2지(2지 자세)는 발동 안 함');

  // 분류기 검증 — V자 vs 붙인 2지 · 교차 손가락
  const twoInfo = makeHand({ ...TWO, cx: 0.5 });
  const vInfo = makeHand({ ...V_SIGN, cx: 0.5, override: vOverride(0.5) });
  const crossInfo = makeHand({ ...CROSSED, cx: 0.5 });
  ok(twoInfo.cls === 'two' && twoInfo.vSpread < 0.55, `V 판정: 붙인 2지는 cls=two · vSpread ${twoInfo.vSpread.toFixed(3)} < 0.55`);
  ok(vInfo.cls === 'v' && vInfo.vSpread >= 0.55, `V 판정: 브이(V)는 cls=v · vSpread ${vInfo.vSpread.toFixed(3)} >= 0.55`);
  ok(crossInfo.cls === 'two' && crossInfo.vSpread <= 0.30, `무량공처 판정: 교차 손가락은 끝 간격 ${crossInfo.vSpread.toFixed(3)} <= 0.30`);
}

/* ---- ③ 스쿠나 해(解): 검지 1개 유지 0.14s 또는 옆·대각선 휘두름 — 3회 연속 ---- */
{
  const e = new GestureEngine('sukuna');
  let all = frames(e, [POINT], nextT(50)); // 2.25s 연속 유지 → 재장전 포함 3회 발동
  ok(cnt(all, 'dismantle') >= 3, `스쿠나 해(解): 검지 유지(0.14s)로 3회 연속 발동 (실제 ${cnt(all, 'dismantle')}회)`);
  ok(all.filter((x) => x.techId === 'dismantle').every((x) => x.opts && Number.isFinite(x.opts.angle)), '스쿠나 해: angle(칼날 기울기) 포함 발동');

  // 옆·대각선 휘두름 — 3회 이상
  const e2 = new GestureEngine('sukuna');
  const swipeEvents = [];
  const swipeOnce = (dirX) => {
    // 손 전체가 3프레임에 걸쳐 옆으로 이동
    for (let i = 0; i < 4; i++) {
      swipeEvents.push(...frames(e2, [{ ...POINT, cx: 0.5 + dirX * i * 0.045 }], nextT(1)));
    }
    swipeEvents.push(...frames(e2, [], nextT(6))); // 270ms 쿨다운 해제
  };
  swipeOnce(1); swipeOnce(-1); swipeOnce(1);
  const sw = swipeEvents.filter((x) => x.techId === 'dismantle');
  ok(sw.length >= 3, `스쿠나 해(解): 옆·대각선 휘두름으로 3회 이상 발동 (실제 ${sw.length}회)`);
  ok(sw.some((x) => x.opts.mode === 'swing'), '스쿠나 해: 휘두름(swing) 모드 감지');
  // 손가락이 검지가 아니면 해가 나가지 않는다
  const e3 = new GestureEngine('sukuna');
  const ev3 = frames(e3, [{ ...THREE_H, override: {} }], nextT(10));
  ok(!ev3.some((x) => x.techId === 'dismantle'), '스쿠나 해: 검지 1개 자세가 아니면 발동 안 함');
}

/* ---- ③ 스쿠나 팔(捌): 주먹/접힘 → 4~5손가락 펼침(0.45s 내) 또는 전진 버스트 · 0.38s 쿨다운 — 3회 연속 ---- */
{
  const e = new GestureEngine('sukuna');
  let all = [];
  for (let round = 0; round < 3; round++) {
    all.push(...frames(e, [FIST], nextT(2)));
    all.push(...frames(e, [OPEN], nextT(1)));
    all.push(...frames(e, [OPEN], nextT(10))); // 450ms > 380ms 쿨다운
  }
  ok(cnt(all, 'cleave') === 3, `스쿠나 팔(捌): 주먹→펼침 버스트로 3회 연속 발동 (실제 ${cnt(all, 'cleave')}회)`);
  ok(!all.some((x) => x.techId === 'fuga' || x.techId === 'dismantle' || x.techId === 'space'), '스쿠나 팔: 다른 수인 오발 없음');

  // 전진 버스트 (손바닥 크기 급증)
  const e2 = new GestureEngine('sukuna');
  const growEv = [];
  growEv.push(...frames(e2, [{ ...OPEN, scale: 1.0 }], nextT(1)));
  growEv.push(...frames(e2, [{ ...OPEN, scale: 1.22 }], nextT(1)));
  growEv.push(...frames(e2, [{ ...OPEN, scale: 1.5 }], nextT(1)));
  ok(growEv.some((x) => x.techId === 'cleave' && x.opts.burst === false), '스쿠나 팔: 전진 버스트(손 크기 급증)로 발동');
  // 정지한 활짝 손바닥만으로는 발동하지 않음 (주먹→펼침/전진 사인이 필요)
  const e3 = new GestureEngine('sukuna');
  const staticEv = frames(e3, [OPEN], nextT(10));
  ok(!staticEv.some((x) => x.techId === 'cleave'), '스쿠나 팔: 가만히 편 손바닥만으로는 발동 안 함');
}

/* ---- ③ 스쿠나 공간참(空) v4.1: V(브이) 만들고 긋기 — 3회 연속 + 붙인 2지 미달 (회귀 2) ---- */
{
  const e = new GestureEngine('sukuna');
  let all = [];
  const vHand = (cx) => ({ ...V_SIGN, cx, handedness: 'Right', override: vOverride(cx) });
  const swipe = (fromCx, toCx) => {
    all.push(...frames(e, [vHand(fromCx)], nextT(2)));
    for (let i = 1; i <= 2; i++) {
      all.push(...frames(e, [vHand(fromCx + (toCx - fromCx) * (i / 2))], nextT(1)));
    }
  };
  swipe(0.35, 0.60);
  all.push(...frames(e, [vHand(0.60)], nextT(14))); // 630ms > 600ms 쿨다운
  swipe(0.60, 0.35);
  all.push(...frames(e, [vHand(0.35)], nextT(14)));
  swipe(0.35, 0.60);
  const sp = all.filter((x) => x.techId === 'space');
  ok(sp.length >= 3, `스쿠나 공간참(空): V자 만들고 긋기로 3회 연속 발동 (실제 ${sp.length}회)`);
  ok(sp.every((x) => x.opts && Number.isFinite(x.opts.angle)), '스쿠나 공간참: angle(시각적 균열 기울기) 포함');
  ok(sp.every((x) => x.opts.mode === 'v_swipe'), '스쿠나 공간참: V 스와이프(v_swipe) 판정으로 발동');
  ok(!all.some((x) => x.techId === 'dismantle' || x.techId === 'cleave' || x.techId === 'fuga' || x.techId === 'shrine'),
    '스쿠나 공간참: V 스와이프에서 다른 수인 오발 없음');

  // 회귀 2: V 없이 검지+중지를 붙인 2지(cls 'two' · vSpread 0.47 < 0.55) 스와이프는 V 조건 미달 → 발동 0회
  const e2 = new GestureEngine('sukuna');
  let twoEv = [];
  const twoSwipe = (fromCx, toCx) => {
    twoEv.push(...frames(e2, [{ ...TWO, cx: fromCx, handedness: 'Right' }], nextT(2)));
    for (let i = 1; i <= 2; i++) {
      twoEv.push(...frames(e2, [{ ...TWO, cx: fromCx + (toCx - fromCx) * (i / 2), handedness: 'Right' }], nextT(1)));
    }
  };
  twoSwipe(0.35, 0.60); twoSwipe(0.60, 0.35); twoSwipe(0.35, 0.60);
  ok(!twoEv.some((x) => x.techId === 'space'), '회귀 2: V 없이 붙인 2지 스와이프는 V 조건 미달로 공간참 발동 0회');
  ok(!e2.label.includes('공간참 준비'), '회귀 2: 붙인 2지는 공간참 준비 문구도 표시되지 않음');

  // V자 가만히 들고 있으면(0.25s+) 발동 없이 '공간참 준비 — V로 긋기!' + 조준선 미리보기
  const e3 = new GestureEngine('sukuna');
  let holdEv = [];
  holdEv.push(...frames(e3, [vHand(0.5)], nextT(4)));  // 135ms
  ok(!e3.spaceAimPreview && !e3.label.includes('공간참 준비'), '스쿠나 공간참: V 유지 0.25초 전에는 준비 문구 없음');
  holdEv.push(...frames(e3, [vHand(0.5)], nextT(3)));  // 270ms ≥ 250ms
  ok(e3.label.includes('공간참 준비 — V로 긋기!'), `스쿠나 공간참: V 유지 0.25초+ 준비 문구 (실제: ${e3.label})`);
  ok(e3.spaceAimPreview === true, '스쿠나 공간참: V 유지 0.25초+ 조준선 미리보기 플래그');
  ok(!holdEv.some((x) => x.techId === 'space'), '스쿠나 공간참: 가만히 든 V는 발동 안 함');
}

/* ---- ③ 스쿠나 개(開 · 푸가): 관대한 양손 활당기기 — 3회 연속 + 문구/차지 ---- */
{
  const e = new GestureEngine('sukuna');
  let all = [];
  const anchorHand = (cx = 0.35) => ({ ...FIST, cx, handedness: 'Left' });
  const drawHand = (cx, spec = FIST) => ({ ...spec, cx, handedness: 'Right' });
  for (let round = 0; round < 3; round++) {
    // 가까이에서 4프레임(135ms) 유지 → 기준 거리 확보
    const nearEv = frames(e, [anchorHand(0.35), drawHand(0.50)], nextT(4));
    all.push(...nearEv);
    if (round === 0) {
      ok(e.label.includes('개 준비 — 당겨서 발사!'), `스쿠나 개: 2손 감지 시 미러 프리뷰 문구 (실제: ${e.label})`);
      ok(e.chargeLevel >= 1, `스쿠나 개: 2손 감지 시 차지 오라 레벨 (실제 ${e.chargeLevel})`);
    }
    // draw 손을 뒤로 당김 (거리 +0.13 >= 0.08) → 즉시 발동
    all.push(...frames(e, [anchorHand(0.35), drawHand(0.63)], nextT(1)));
    // 쿨다운 520ms 대기
    all.push(...frames(e, [], nextT(12)));
  }
  ok(cnt(all, 'fuga') === 3, `스쿠나 개(開): 관대한 양손 활당기기로 3회 연속 발동 (실제 ${cnt(all, 'fuga')}회)`);

  // anchor 로 검지(point)·느슨한 손(other)도 허용 + 당긴 뒤 펼치기(justOpen) 발사
  const e2 = new GestureEngine('sukuna');
  const evA = [];
  // 검지 anchor + 주먹 draw
  evA.push(...frames(e2, [{ ...POINT, cx: 0.35, handedness: 'Left' }, drawHand(0.50)], nextT(4)));
  ok(!evA.some((x) => x.techId === 'dismantle'), '스쿠나 개: 양손 활 문맥에서는 검지 anchor의 해(解) 오발 없음');
  evA.push(...frames(e2, [{ ...POINT, cx: 0.35, handedness: 'Left' }, drawHand(0.63)], nextT(1)));
  ok(evA.some((x) => x.techId === 'fuga'), '스쿠나 개: 검지(point) anchor 혼합 허용 → 발동');
  frames(e2, [], nextT(13));

  // 당긴 뒤 펼치기 (justOpen)
  const evB = [];
  evB.push(...frames(e2, [anchorHand(0.35), drawHand(0.50)], nextT(4)));
  evB.push(...frames(e2, [anchorHand(0.35), drawHand(0.56)], nextT(1))); // 약한 당김(0.06 < 0.08) → 아직 발동 X
  ok(!evB.some((x) => x.techId === 'fuga'), '스쿠나 개: 0.08 미만 당김은 아직 발동 안 함');
  evB.push(...frames(e2, [anchorHand(0.35), drawHand(0.56, OPEN)], nextT(1))); // 뒷손을 펼치며 놓기
  ok(evB.some((x) => x.techId === 'fuga'), '스쿠나 개: 당긴 뒷손을 펼치며 놓아도 발동 (justOpen)');
  ok(!evB.some((x) => x.techId === 'cleave'), '스쿠나 개: 발사 순간 팔(cleave) 오발 없음(우선순위)');

  // 한 손만으로는 발동 금지 · 두 손을 가만히 들고만 있어도 금지
  const e3 = new GestureEngine('sukuna');
  const oneEv = frames(e3, [FIST], nextT(10));
  ok(!oneEv.some((x) => x.techId === 'fuga'), '스쿠나 개: 한 손만으로는 발동 안 함');
  const e4 = new GestureEngine('sukuna');
  const stillEv = frames(e4, [anchorHand(0.33), drawHand(0.52)], nextT(20));
  ok(!stillEv.some((x) => x.techId === 'fuga'), '스쿠나 개: 두 손을 가만히 들고만 있으면 발동 안 함');
}

/* ---- ③ 스쿠나 복마어주자(領): A-프레임 삼각형 텐트 0.35초 — 3회 연속 ---- */
{
  const e = new GestureEngine('sukuna');
  let all = [];
  for (let round = 0; round < 3; round++) {
    all.push(...frames(e, AFRAME, nextT(9))); // 9프레임 = 8*45=360ms ≥ 350ms
    all.push(...frames(e, [], nextT(2)));      // 풀었다 다시
  }
  const sh = all.filter((x) => x.techId === 'shrine');
  ok(sh.length >= 3, `스쿠나 복마어주자(領): A-프레임 텐트 0.35초 유지로 3회 연속 발동 (실제 ${sh.length}회)`);
  ok(!all.some((x) => x.techId === 'fuga'), '스쿠나 복마어주자: A-프레임 중 개(활) 오발 없음');

  // 손목이 너무 좁으면(wristDist < 0.10) 금지
  const e2 = new GestureEngine('sukuna');
  const closeEv = frames(e2, [aframeHand('L', 0.47), aframeHand('R', 0.53)], nextT(10));
  ok(!closeEv.some((x) => x.techId === 'shrine'), '스쿠나 복마어주자: 손목 간격이 0.10 미만이면 발동 안 함');
  // 손목이 너무 넓으면(> 0.78) 금지
  const e3 = new GestureEngine('sukuna');
  const wideEv = frames(e3, [aframeHand('L', 0.18), aframeHand('R', 0.82)], nextT(10));
  ok(!wideEv.some((x) => x.techId === 'shrine'), '스쿠나 복마어주자: 손목 간격이 0.78 초과면 발동 안 함');
  // 윗손끝이 서로 멀면(topTipDist > 0.18) 금지 — 손끝을 벌린 합장 수인 두 손
  const e4 = new GestureEngine('sukuna');
  const wideTips = [
    { ...MR, cx: 0.35, handedness: 'Left', override: { 10: [0.42, 0.62], 11: [0.42, 0.55], 12: [0.42, 0.47], 14: [0.45, 0.64], 15: [0.45, 0.58], 16: [0.45, 0.50] } },
    { ...MR, cx: 0.65, handedness: 'Right', override: { 10: [0.58, 0.62], 11: [0.58, 0.55], 12: [0.58, 0.47], 14: [0.55, 0.64], 15: [0.55, 0.58], 16: [0.55, 0.50] } }
  ];
  const splitEv = frames(e4, wideTips, nextT(10));
  ok(!splitEv.some((x) => x.techId === 'shrine'), '스쿠나 복마어주자: 윗손끝이 서로 멀면(topTipDist > 0.18) 발동 안 함');
}

/* ---- 회귀 1 (v4.1): 복마어주자 A-프레임 유지 → 발동 → 양손 벌리며 풀기 → 개(開) 발동 0회 ---- */
{
  const e = new GestureEngine('sukuna');
  let all = [];
  // ① 텐트 형성(대칭 합장 → A-프레임) → 0.35초 유지 → 복마어주자 발동 1회
  all.push(...frames(e, [aframeHand('L', 0.32), aframeHand('R', 0.68)], nextT(2)));
  all.push(...frames(e, [aframeHand('L', 0.38), aframeHand('R', 0.62)], nextT(2)));
  all.push(...frames(e, AFRAME, nextT(9)));
  ok(cnt(all, 'shrine') === 1, `회귀 1: 복마어주자 A-프레임 0.35초 → 발동 1회 (실제 ${cnt(all, 'shrine')}회)`);
  ok(cnt(all, 'fuga') === 0, '회귀 1: 복마어주자 형성·유지 중 개(開) 발동 0회');

  // ② 풀기: 한 손은 주먹(활 anchor), 다른 손은 펴짐(draw) 상태로 양손을 벌리며 아래로 내림
  //    (기존 v4.0.0 에서는 두 손 거리가 0.08+ 벌어지며 개(開)가 오발되던 시나리오)
  for (let i = 0; i < 30; i++) {
    const k = Math.min(1, i / 12);   // 12프레임(540ms)에 걸쳐 빠르게 벌리며 하강
    all.push(...frames(e, [
      { ...FIST, cx: 0.42 - 0.22 * k, handedness: 'Left', shift: [0, 0.12 * k] },
      { ...OPEN, cx: 0.58 + 0.22 * k, handedness: 'Right', shift: [0, 0.12 * k] }
    ], nextT(1)));
  }
  ok(cnt(all, 'fuga') === 0, `회귀 1: 복마어주자 발동 후 양손 벌리며 풀기(1.35초) → 개(開) 발동 0회 (실제 ${cnt(all, 'fuga')}회)`);

  // ③ 억제(1.2초)가 끝난 뒤에는 정상적인 양손 활당기기로 개(開)가 다시 발동된다
  all.push(...frames(e, [], nextT(4)));
  all.push(...frames(e, [{ ...FIST, cx: 0.35, handedness: 'Left' }, { ...FIST, cx: 0.50, handedness: 'Right' }], nextT(4)));
  all.push(...frames(e, [{ ...FIST, cx: 0.35, handedness: 'Left' }, { ...FIST, cx: 0.63, handedness: 'Right' }], nextT(1)));
  ok(cnt(all, 'fuga') === 1, `회귀 1: 억제 종료 후 정상 활당기기는 발동 (총 fuga ${cnt(all, 'fuga')}회)`);

  // ④ justOpen 형태(주먹→펴짐 + 벌림)로 풀어도 오발 0회 + A-프레임 유지 1.5초 초과 후 풀어도 0회
  const e2 = new GestureEngine('sukuna');
  let r2 = [];
  r2.push(...frames(e2, AFRAME, nextT(9)));                     // 발동
  r2.push(...frames(e2, [{ ...FIST, cx: 0.40, handedness: 'Left' }, { ...FIST, cx: 0.60, handedness: 'Right' }], nextT(3)));
  r2.push(...frames(e2, [{ ...FIST, cx: 0.36, handedness: 'Left' }, { ...OPEN, cx: 0.64, handedness: 'Right' }], nextT(2)));
  r2.push(...frames(e2, [{ ...FIST, cx: 0.30, handedness: 'Left' }, { ...OPEN, cx: 0.70, handedness: 'Right' }], nextT(3)));
  ok(cnt(r2, 'shrine') === 1 && cnt(r2, 'fuga') === 0, `회귀 1: justOpen(주먹→펴짐)으로 풀어도 개 발동 0회 (fuga ${cnt(r2, 'fuga')}회)`);

  const e3 = new GestureEngine('sukuna');
  let r3 = [];
  r3.push(...frames(e3, AFRAME, nextT(40)));  // 1.76초 유지 (shrineMaxReadyMs 1.5초 경과 후에도 텐트 유지)
  r3.push(...frames(e3, [{ ...FIST, cx: 0.36, handedness: 'Left' }, { ...OPEN, cx: 0.64, handedness: 'Right', shift: [0, 0.08] }], nextT(2)));
  r3.push(...frames(e3, [{ ...FIST, cx: 0.26, handedness: 'Left', shift: [0, 0.14] }, { ...OPEN, cx: 0.74, handedness: 'Right', shift: [0, 0.14] }], nextT(3)));
  ok(cnt(r3, 'fuga') === 0, `회귀 1: A-프레임을 1.5초 넘게 유지한 뒤 풀어도 개 발동 0회 (실제 ${cnt(r3, 'fuga')}회)`);
}

/* ---- 수인 데이터 ↔ 캐릭터 기술 매핑 (v4: 10기술) ---- */
section('2-b. 수인 데이터 ↔ 캐릭터 기술 매핑 · v4 데이터 필드');
{
  const expect = {
    gojo: { infinity: 'both_open_front', blue: 'open_to_fist', red: 'point_thrust', purple: 'gather_purple', void: 'crossed_fingers' },
    sukuna: { dismantle: 'stroke', cleave: 'fist_open', space: 'v_swipe', fuga: 'bow_draw', shrine: 'a_frame' }
  };
  let count = 0;
  for (const c of CHARACTERS) {
    for (const t of c.techniques) {
      count++;
      ok(t.gestureId === expect[c.id][t.id], `${c.id}.${t.id} gestureId = ${expect[c.id][t.id]} (실제 ${t.gestureId})`);
      ok(GESTURE_LIBRARY[t.gestureId] && GESTURE_LIBRARY[t.gestureId].short, `GESTURE_LIBRARY 에 ${t.gestureId} 등록`);
      ok(typeof t.dockLabel === 'string' && t.dockLabel.length > 0, `${c.id}.${t.id} dockLabel(터치 도크 버튼) 존재`);
      ok(typeof t.castBanner === 'string' && t.castBanner.length > 0, `${c.id}.${t.id} castBanner 존재`);
    }
  }
  ok(count === 10, `기술 10개 (실제 ${count})`);
  ok(Object.keys(GESTURE_LIBRARY).length === 10, `GESTURE_LIBRARY 수인 10종 (실제 ${Object.keys(GESTURE_LIBRARY).length})`);
  const k = (id) => getTechnique('sukuna', id);
  ok(k('space') && k('space').kanji === '空' && k('space').name === '공간참', '스쿠나 공간참(空) 정식 등록');
  ok(k('fuga').dockLabel === '개 開' && k('fuga').castBanner === '푸가 · 開', '개(開): 터치 도크 버튼 "개 開" + 플래시 대사 "푸가 · 開"');
  ok(k('fuga').firePillar === true && k('fuga').furnaceFlame === true, '개(開): firePillar + furnaceFlame 데이터 필드');
  ok(k('shrine').dockLabel === '복마어주자 領' && k('shrine').glyph === '領', '복마어주자: dockLabel/문양 領');
  ok(k('shrine').gestureId === 'a_frame' && k('shrine').params.duration === 12.0, '복마어주자: A-프레임 수인 + 12초');
  // 공격 기술 사거리 = Infinity
  const attacks = [getTechnique('gojo', 'blue'), getTechnique('gojo', 'red'), getTechnique('gojo', 'purple'),
    k('dismantle'), k('cleave'), k('space'), k('fuga')];
  ok(attacks.every((t) => t.range === Infinity), '모든 공격 기술 range === Infinity');
  ok(getTechnique('gojo', 'void').params.duration === 12.0, '무량공처: 12초');
  ok(['infinity', 'blue', 'red', 'purple', 'void'].every((id) => getTechnique('gojo', id).sixEyesFlash === true), '고죠 5기술 육안 플래시 유지');
  ok(Array.isArray(k('dismantle').slashPalette) && k('dismantle').slashPalette.length === 3, '해: 백·흑·적 삼색 유지');
  ok(k('cleave').webSlash === true && k('space').spaceSlash === true, '팔 webSlash · 공간참 spaceSlash');
}

/* ================================================================== */
/* 4. 정중앙 발사 · 무한 사거리 · rawDt — TechniqueSystem 통합 테스트        */
/* ================================================================== */
section('3. TechniqueSystem — 모든 공격 기술 정중앙 발사 (방향 왜곡 0)');

function makeStubPlayer(state) {
  const pos = new THREE.Vector3(state.x || 0, state.y || 0, state.z || 0);
  return {
    pos,
    yaw: state.yaw || 0,
    pitch: state.pitch || 0,
    getPosition: () => pos,
    getAim: (o, d) => {
      o.set(pos.x, pos.y + 1.66, pos.z);
      const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
      const sy = Math.sin(state.yaw), cy = Math.cos(state.yaw);
      d.set(-sy * cp, sp, -cy * cp);
      return { origin: o, dir: d };
    },
    playCastPose() {}, addShake() {}, kickFov() {}, applyImpulse() {},
    onFlyChange: null, onJoystick: null
  };
}

function makeTechEnv({ charId = 'gojo', rayHitDist = null, bosses = [], yaw = 0.4, pitch = 0.08 } = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 4000);
  camera.rotation.order = 'YXZ';
  const playerState = { yaw, pitch, x: 0, y: 0, z: 0 };
  const player = makeStubPlayer(playerState);
  camera.position.set(playerState.x, playerState.y + 1.66, playerState.z);
  camera.rotation.set(pitch, yaw, 0);
  camera.updateMatrixWorld(true);

  const calls = { cut: [], blast: [], implode: [], erase: [], scorch: [], crater: [], flash: 0, ring: 0, glow: 0, dust: 0, fugaBlast: 0, fugaDraw: 0, audioPlay: [] };
  const destruction = {
    spawnRing() { calls.ring++; }, spawnFlash() { calls.flash++; }, spawnGlow() { calls.glow++; }, spawnDust() { calls.dust++; }, spawnDebris() {},
    cutAlongSegment(p0, p1, width, opts) { calls.cut.push({ p0: p0.clone(), p1: p1.clone(), width, opts: { ...opts } }); return { cells: 1, bosses: 0 }; },
    blastSphere(center, radius, opts) { calls.blast.push({ center: center.clone ? center.clone() : new THREE.Vector3(center.x, center.y, center.z), radius, opts: { ...opts } }); return { cells: 1, props: 0, bosses: 0 }; },
    implodeSphere(center, radius, opts) { calls.implode.push({ center: center.clone(), radius, opts: { ...opts } }); return { cells: 1, props: 0, bosses: 0 }; },
    eraseAlongRay(p0, dir, length, radius, opts) { calls.erase.push({ p0: p0.clone(), dir: dir.clone(), length, radius, opts }); return { cells: 1, bosses: 0 }; },
    scorch(pos, r) { calls.scorch.push({ pos: { ...pos }, r }); }, crater(pos, r) { calls.crater.push({ pos: { ...pos }, r }); },
    update() {}, reset() {}, onHitBosses: null
  };
  const world = {
    cells: [],
    // rayHitDist 가 있으면 "정면 rayHitDist m 지점의 벽/지면"을 반환 (정중앙 광선 위의 평면)
    raycast(origin, dir, maxDist) {
      if (rayHitDist === null) return null;
      const hitPoint = playerState._hitPoint || (playerState._hitPoint = new THREE.Vector3(
        playerState.x + (-Math.sin(yaw) * Math.cos(pitch)) * rayHitDist,
        playerState.y + 1.66 + Math.sin(pitch) * rayHitDist,
        playerState.z + (-Math.cos(yaw) * Math.cos(pitch)) * rayHitDist
      ));
      const t = (hitPoint.x - origin.x) * dir.x + (hitPoint.y - origin.y) * dir.y + (hitPoint.z - origin.z) * dir.z;
      if (t < 0 || t > maxDist) return null;
      return { type: 'cell', dist: t, t, cell: null, point: hitPoint.clone() };
    },
    isFreeSpot: () => true, hasGround: () => true
  };
  const audio = {
    play(s) { calls.audioPlay.push(s && s.pattern ? s.pattern : s); return null; },
    boom() {}, slash() {}, collapse() {}, portal() {}, hit() {}, deflect() {}, ui() {},
    fugaDraw() { calls.fugaDraw++; }, fugaBlast() { calls.fugaBlast++; }
  };
  const moods = [];
  const domains = [];
  const rendererEngine = { quality: { fxLights: 2 }, setMood(m) { moods.push(m); } };
  const hooks = {
    onTechnique() {},
    onDomain(mood, kind) { domains.push({ mood, kind }); },
    getBosses: () => bosses
  };
  const ts = new TechniqueSystem({ scene, camera, player, world, destruction, audio, rendererEngine, hooks });
  ts.setCharacter(getCharacter(charId));
  return { ts, camera, scene, player, playerState, calls, moods, domains, world };
}
const centerDir = (camera) => camera.getWorldDirection(new THREE.Vector3()).normalize();
const sameDir = (a, b, eps = 1e-6) => Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps && Math.abs(a.z - b.z) < eps;

{
  // 고죠 공격 3종 + 스쿠나 공격 4종 모두 — 손 스와이프 각도를 아무리 꺾어도 발사 방향은 카메라 정중앙 그대로
  const cases = [
    ['gojo', 'blue', { angle: 2.4, dirX: -1, dirY: 0.3 }],
    ['gojo', 'red', { angle: -1.7, dirX: 1, dirY: -0.8 }],
    ['gojo', 'purple', { angle: 0.9, dirX: 0.2, dirY: 0.9 }],
    ['sukuna', 'dismantle', { angle: 1.25, dirX: 1, dirY: -1 }],
    ['sukuna', 'cleave', { angle: 2.9, dirX: -1, dirY: -0.2 }],
    ['sukuna', 'space', { angle: -0.7, dirX: 0.5, dirY: 0.8 }],
    ['sukuna', 'fuga', { angle: 3.0, dirX: -0.6, dirY: 0.4 }]
  ];
  for (const [charId, techId, opts] of cases) {
    const env = makeTechEnv({ charId, rayHitDist: 30 });
    const { ts, camera } = env;
    const before = centerDir(camera);
    const casted = ts.cast(techId, { ...opts });
    ok(casted === true, `${techId}: 발동 성공`);
    const rec = ts.lastCast;
    ok(rec && rec.techId === techId && sameDir(rec.dir, before), `${techId}: 발사 방향 === camera.getWorldDirection (왜곡 0)`);
    if (Number.isFinite(opts.angle) && (techId === 'dismantle' || techId === 'space')) {
      ok(rec && near(rec.roll, opts.angle, 1e-9), `${techId}: 스와이프 각도는 시각적 roll 에만 반영 (roll=${rec.roll})`);
    }
    // 전진형(해·공간참)은 타이머 실행 후 절단 선분도 정중앙 방향과 완전히 평행한지
    for (let i = 0; i < 45; i++) ts.update(0.05, 0.05);
    if (techId === 'dismantle' || techId === 'space') {
      ok(env.calls.cut.length >= 1, `${techId}: 충돌 지점에 절단 실행됨`);
      const allParallel = env.calls.cut.every((c) => {
        const seg = c.p1.clone().sub(c.p0).normalize();
        return Math.abs(seg.x - before.x) < 1e-6 && Math.abs(seg.y - before.y) < 1e-6 && Math.abs(seg.z - before.z) < 1e-6;
      });
      ok(allParallel, `${techId}: 모든 절단 선분이 정중앙 방향과 완전히 평행 (방향 왜곡 0)`);
    }
    if (techId === 'blue' || techId === 'red' || techId === 'purple' || techId === 'fuga' || techId === 'cleave') {
      // 충돌 지점은 정중앙 광선 위에 있어야 함 (dir 에 수직 오프셋 0)
      const centers = [];
      if (techId === 'blue') centers.push(...env.calls.implode.map((c) => c.center));
      if (techId === 'red') centers.push(...env.calls.blast.map((c) => c.center));
      if (techId === 'purple') centers.push(...env.calls.blast.map((c) => c.center));
      if (techId === 'fuga') centers.push(...env.calls.blast.map((c) => c.center));
      if (techId === 'cleave') centers.push(...env.calls.cut.map((c) => c.p0.clone().add(c.p1).multiplyScalar(0.5)));
      ok(centers.length >= 1, `${techId}: 폭발/절단 지점 생성`);
      if (centers.length) {
        // 원점 → 지점 벡터를 직선 정중앙에 정사영했을 때 수직 거리가 0 에 가까워야 한다
        const origin = rec.origin;
        const offAxis = centers.every((p) => {
          const v = new THREE.Vector3(p.x - origin.x, p.y - origin.y, p.z - origin.z);
          const t = v.dot(before);
          const perp = v.clone().addScaledVector(before, -t).length();
          // blue/red 는 충돌점에서 진행 방향으로 1.3~1.4m, cleave 는 절단선 중점(반경 내 랜덤 오프셋은 p0/p1 축 방향으로만)
          return perp < 1.6;
        });
        ok(offAxis, `${techId}: 타격 지점이 화면 정중앙 광선 위에 위치 (수직 오프셋 < 1.6m)`);
      }
    }
  }
}

/* ---- 무한 사거리: 130m+ 원거리 명중 ---- */
section('4. 무한 사거리 — 130m+ 원거리 명중 · 충돌 종료 · 1000m 우주 이탈 회수');
{
  const env = makeTechEnv({ charId: 'sukuna', rayHitDist: 135 });
  const before = centerDir(env.camera);
  env.ts.cast('dismantle', { angle: 0 });
  for (let i = 0; i < 8; i++) env.ts.update(0.05, 0.05);
  ok(env.calls.cut.length === 4, `해: 4겹 참격 모두 135m 원거리 지점까지 절단 (실제 ${env.calls.cut.length})`);
  const c0 = env.calls.cut[0];
  ok(c0 && c0.p1.distanceTo(c0.p0) >= 130, `해: 절단 선분 길이 ${c0 ? c0.p1.distanceTo(c0.p0).toFixed(1) : '?'}m ≥ 130m`);
  const hitPt = c0.p0.clone().addScaledVector(before, 135);
  ok(c0 && c0.p1.distanceTo(hitPt) < 4.5, '해: 절단 종점이 원거리 충돌 지점에 위치');

  // 공간참 140m
  const env2 = makeTechEnv({ charId: 'sukuna', rayHitDist: 140 });
  env2.ts.cast('space', { angle: 0.3 });
  for (let i = 0; i < 4; i++) env2.ts.update(0.05, 0.05);
  const sc = env2.calls.cut[0];
  ok(sc && sc.p1.distanceTo(sc.p0) >= 135, `공간참: 원거리 절단 길이 ${sc ? sc.p1.distanceTo(sc.p0).toFixed(1) : '?'}m ≥ 135m`);
  ok(env2.calls.blast.length >= 1 && env2.calls.blast[0].center.distanceTo(env2.calls.cut[0].p0) > 100, '공간참: 140m 맞은편 지점에서 폭발');

  // 허식 자 135m 비행 후 폭발
  const env3 = makeTechEnv({ charId: 'gojo', rayHitDist: 135 });
  env3.ts.cast('purple', {});
  for (let i = 0; i < 80 && env3.calls.blast.length === 0; i++) env3.ts.update(0.05, 0.05);
  ok(env3.calls.blast.length === 1, '허식 자: 135m 원거리 명중 폭발');
  if (env3.calls.blast[0]) {
    const p = env3.calls.blast[0].center;
    ok(Math.hypot(p.x - env3.ts.lastCast.origin.x, p.z - env3.ts.lastCast.origin.z) > 120, '허식 자: 폭발 지점이 120m 이상 원거리');
  }

  // 개(開) 135m 비행 후 폭발
  const env4 = makeTechEnv({ charId: 'sukuna', rayHitDist: 135 });
  env4.ts.cast('fuga', {});
  for (let i = 0; i < 60 && env4.calls.blast.length === 0; i++) env4.ts.update(0.05, 0.05);
  ok(env4.calls.blast.length === 1 && env4.calls.blast[0].opts.kind === 'fireball', '개(開): 135m 원거리 명중 fireball 폭발');

  // 보스 원거리 (130m+) 명중 판정 — raycastAim 이 주령을 찾는다
  const bossPos = new THREE.Vector3(0, 0, 8 - 132); // 플레이어(0,0,8), 중앙 방향은 yaw/pitch 보정 필요하므로 직접 광선 위에 배치
  const envB = makeTechEnv({ charId: 'sukuna', yaw: 0, pitch: 0, rayHitDist: null });
  const originB = new THREE.Vector3(0, 1.66, 8);
  const dirB = centerDir(envB.camera);
  const bp = originB.clone().addScaledVector(dirB, 132);
  bp.y = 0;
  const bossStub = { alive: true, dying: false, radius: 2.6, chestY: 2.6, group: { position: new THREE.Vector3(bp.x, 0, bp.z) }, body: { position: { y: 0 } } };
  envB.ts.hooks.getBosses = () => [bossStub];
  const hitB = envB.ts.raycastAim(originB, dirB, MAX_RANGE);
  ok(hitB && hitB.type === 'boss' && hitB.dist > 120, `raycastAim: 120m+ 원거리 주령 명중 (${hitB ? hitB.dist.toFixed(1) : 'null'}m)`);
  envB.ts.cast('dismantle', { angle: 0 });
  for (let i = 0; i < 8; i++) envB.ts.update(0.05, 0.05);
  ok(envB.calls.cut.length >= 1 && envB.calls.cut[0].p1.distanceTo(envB.calls.cut[0].p0) > 120, '해: 원거리 주령까지 절단 선분 도달');

  // 지면·건물 충돌 시 그 지점에서 종료 (사거리 무제한이어도 관통하지 않음)
  const envG = makeTechEnv({ charId: 'gojo', rayHitDist: 12 });
  envG.ts.cast('purple', {});
  for (let i = 0; i < 60 && envG.calls.blast.length === 0; i++) envG.ts.update(0.05, 0.05);
  const bpG = envG.calls.blast[0] && envG.calls.blast[0].center;
  ok(bpG && bpG.distanceTo(envG.calls.blast[0].center) === 0 && Math.hypot(bpG.x - envG.ts.lastCast.origin.x, bpG.y - envG.ts.lastCast.origin.y, bpG.z - envG.ts.lastCast.origin.z) <= 15, `허식 자: 12m 충돌 지점에서 폭발 종료 (${bpG ? Math.hypot(bpG.x - envG.ts.lastCast.origin.x, bpG.y - envG.ts.lastCast.origin.y, bpG.z - envG.ts.lastCast.origin.z).toFixed(1) : '?'}m)`);

  // 1000m 우주 이탈 → 조용히 회수 (폭발·피해 없음)
  const envS = makeTechEnv({ charId: 'gojo', rayHitDist: null });
  envS.ts.cast('purple', {});
  for (let i = 0; i < 120; i++) envS.ts.update(0.1, 0.1); // 12초 → charge 0.95 + 비행 1000/62=16.1s → 부족하지만 아래 fuga 로 확실히 확인
  envS.ts.update(0.1, 0.1);
  const envS2 = makeTechEnv({ charId: 'sukuna', rayHitDist: null });
  envS2.ts.cast('fuga', {});
  let maxEffects = 0;
  for (let i = 0; i < 140; i++) { envS2.ts.update(0.1, 0.1); maxEffects = Math.max(maxEffects, envS2.ts.effects.length); }
  ok(envS2.calls.blast.length === 0 && envS2.ts.lastExplosion === null, '개(開): 아무것도 못 맞고 하늘로 → 1000m 우주 이탈 시 폭발 없이 조용히 회수');
  ok(envS2.ts.effects.length === 0, `개(開): 우주 이탈 후 이펙트 완전 정리 (남은 ${envS2.ts.effects.length})`);
  ok(envS2.ts.timers.length === 0, '개(開): 타이머 누수 없음');
}

/* ---- 개(開 · 푸가) 발사 → 거대 불기둥 폭발 통합 테스트 ---- */
section('5. 개(開 · 푸가) — 화로 수렴 → 초고속 화염 화살 → 거대 불기둥 폭발 통합');
{
  const env = makeTechEnv({ charId: 'sukuna', rayHitDist: 42, yaw: 0, pitch: -0.05 });
  const before = centerDir(env.camera);
  const casted = env.ts.cast('fuga', { angle: 1.2, pull: 0.15 });
  ok(casted && env.calls.audioPlay.includes('fuga'), '개: 발동 + 활시위 사운드 패턴 재생');
  ok(env.calls.fugaDraw === 1, '개: 활시위 당김 사운드(fugaDraw) 재생');
  // charge 0.2s (4스텝) + 비행 42m/150 = 0.28s (6스텝)
  let step = 0;
  while (env.calls.blast.length === 0 && step < 30) { env.ts.update(0.05, 0.05); step++; }
  ok(env.calls.blast.length === 1, '개: 화염 화살 명중 → 폭발 1회');
  const b = env.calls.blast[0];
  ok(b && b.opts.kind === 'fireball' && b.radius === 22, '개: fireball 폭발 반경 22m');
  ok(env.ts.lastExplosion && Math.abs(env.ts.lastExplosion.radius - 22) < 1e-9, '개: lastExplosion 기록');
  ok(env.ts.log.some((e) => e.type === 'fugaExplode'), '개: fugaExplode 이벤트 기록');
  const ep = b.center;
  ok(Math.abs(ep.y - 1.2) < 0.01 || ep.y >= 1.0, `개: 충돌 지점 높이 보정 (y=${ep.y.toFixed(2)})`);
  const offAxis = new THREE.Vector3(ep.x - env.ts.lastCast.origin.x, 0, ep.z - env.ts.lastCast.origin.z);
  const hlen = Math.hypot(before.x, before.z);
  const horiz = offAxis.dot(new THREE.Vector3(before.x / hlen, 0, before.z / hlen)) - Math.hypot(offAxis.x, offAxis.z);
  ok(Math.abs(horiz) < 2.6, '개: 폭발 지점이 중앙 조준선 직선 위 (수평 오프셋 < 2.6m)');
  ok(env.calls.scorch.length >= 1 && env.calls.scorch[0].r >= 13, '개: 초토화(scorch) 반경 ≥ 13m');
  ok(env.calls.crater.length >= 1 && env.calls.crater[0].r >= 8, '개: 크레이터 생성');
  ok(env.ts._pillarCount === 3, `개: 거대 불기둥 3겹 생성 (실제 ${env.ts._pillarCount})`);
  const beams = env.ts.root.children.filter((c) => c.isMesh && c.geometry === env.ts.geos.beam);
  ok(beams.length >= 6, `개: 화면에 수직 불기둥 빔 메시 ${beams.length}개 존재 (3겹 × 코어)`);
  ok(beams.some((m) => m.scale.z >= 20), '개: 불기둥 높이 ≥ 20m 의 거대 크기');
  ok(env.calls.fugaBlast >= 1, '개: 폭발 사운드(fugaBlast) 재생');
  // 불기둥은 수명이 지나면 정상 소멸
  for (let i = 0; i < 60; i++) env.ts.update(0.05, 0.05);
  ok(env.ts.root.children.filter((c) => c.isMesh && c.geometry === env.ts.geos.beam).length === 0, '개: 불기둥 이펙트 정상 소멸');
}
{
  // 수인(관대한 양손) → 개 이벤트 → TechniqueSystem 발사 통합
  const e = new GestureEngine('sukuna');
  let ev = [];
  ev.push(...frames(e, [{ ...FIST, cx: 0.35, handedness: 'Left' }, { ...FIST, cx: 0.50, handedness: 'Right' }], nextT(4)));
  ev.push(...frames(e, [{ ...FIST, cx: 0.35, handedness: 'Left' }, { ...FIST, cx: 0.63, handedness: 'Right' }], nextT(1)));
  const fugaEv = ev.find((x) => x.techId === 'fuga');
  ok(!!fugaEv, '수인→기술: 양손 활당기기로 fuga 이벤트 발생');
  const env = makeTechEnv({ charId: 'sukuna', rayHitDist: 36 });
  const casted = env.ts.cast('fuga', fugaEv ? fugaEv.opts : {});
  ok(casted === true, '수인→기술: fuga 이벤트가 TechniqueSystem.cast 로 연결');
  for (let i = 0; i < 30 && env.calls.blast.length === 0; i++) env.ts.update(0.05, 0.05);
  ok(env.calls.blast.length === 1 && env.calls.blast[0].opts.kind === 'fireball', '수인→기술: 개 발사 → 거대 불기둥 폭발');
}

/* ================================================================== */
/* 6. 영역전개 12.0초 자동 종료 + 조기 해제                               */
/* ================================================================== */
section('6. 영역전개(무량공처·복마어주자) — 12.0초 자동 종료 + 조기 해제');
{
  ok(DOMAIN_DURATION === 12.0, `DOMAIN_DURATION === 12.0 (실제 ${DOMAIN_DURATION})`);

  // 무량공처: 슬로모션(dt=0.001)이라도 rawDt 0.1 기준으로 12초 뒤 자동 종료
  const env = makeTechEnv({ charId: 'gojo' });
  env.ts.cast('void', {});
  for (let i = 0; i < 25; i++) env.ts.update(0.001, 0.05); // 1.25s → castTime 1.2 경과 → 영역 개방
  ok(env.ts.domain && env.ts.domain.type === 'void', '무량공처: castTime 후 영역 개방');
  ok(env.ts.log.some((e) => e.type === 'domainStart' && e.duration === 12.0), '무량공처: domainStart(12.0s) 기록');
  ok(env.ts.domain && env.ts.domain.max === 12.0 && env.ts.domain.timer > 11.5, '무량공처: 타이머 12.0초로 시작');
  const startClock = env.ts.clock;
  // 11.8초 경과 (dt 는 계속 0.001 슬로모션)
  for (let i = 0; i < 118; i++) env.ts.update(0.001, 0.1);
  ok(env.ts.domain && !env.ts.domain.ending, '무량공처: 11.8초 시점에는 아직 종료 전 (자동 종료는 12.0초)');
  for (let i = 0; i < 3; i++) env.ts.update(0.001, 0.1); // 12.1초
  ok(env.ts.domain && env.ts.domain.ending === true, '무량공처: 12.0초 경과 → 자동 종료(fade) 시작');
  ok(env.ts.log.some((e) => e.type === 'domainEnding' && e.reason === 'auto'), '무량공처: domainEnding(auto) 기록');
  ok(env.ts.log.some((e) => e.type === 'domainEnding' && e.reason === 'auto') && env.ts.clock - startClock >= 12.0, '무량공처: 자동 종료 시각 ≥ 시작 + 12.0초');
  for (let i = 0; i < 12; i++) env.ts.update(0.001, 0.1); // fade 0.8초 완료
  ok(env.ts.domain === null, '무량공처: 페이드아웃 후 영역 완전 종료 → 도시 복귀');
  ok(env.moods[env.moods.length - 1] === null && env.domains[env.domains.length - 1].mood === null, '무량공처: 렌더 무드/오버레이 해제(null)');

  // 복마어주자: 동일하게 12.0초 자동 종료
  const env2 = makeTechEnv({ charId: 'sukuna' });
  env2.ts.cast('shrine', {});
  for (let i = 0; i < 30; i++) env2.ts.update(0.001, 0.05); // 1.5s → castTime 1.4
  ok(env2.ts.domain && env2.ts.domain.type === 'shrine', '복마어주자: castTime 후 영역 개방');
  ok(env2.ts.domain && env2.ts.domain.max === 12.0 && env2.ts.domain.timer > 11.8, '복마어주자: 타이머 12.0초로 시작');
  for (let i = 0; i < 118; i++) env2.ts.update(0.001, 0.1);
  ok(env2.ts.domain && !env2.ts.domain.ending, '복마어주자: 11.8초 시점에는 아직 종료 전');
  for (let i = 0; i < 3; i++) env2.ts.update(0.001, 0.1);
  ok(env2.ts.domain && env2.ts.domain.ending === true, '복마어주자: 12.0초 경과 → 자동 종료 시작');
  for (let i = 0; i < 13; i++) env2.ts.update(0.001, 0.1);
  ok(env2.ts.domain === null, '복마어주자: 페이드아웃 후 영역 완전 종료');

  // 조기 해제 — 領域 해제(endDomain) 버튼
  const env3 = makeTechEnv({ charId: 'gojo' });
  env3.ts.cast('void', {});
  for (let i = 0; i < 25; i++) env3.ts.update(0.001, 0.05);
  ok(env3.ts.domain && !env3.ts.domain.ending, '무량공처: 조기 해제 전 활성');
  const ended = env3.ts.endDomain();
  ok(ended === true && env3.ts.domain && env3.ts.domain.ending, '領域 해제 버튼(endDomain): 즉시 종료 시작');
  ok(env3.ts.log.some((e) => e.type === 'domainEnd' && e.reason === 'manual'), '領域 해제: domainEnd(manual) 기록');
  for (let i = 0; i < 12; i++) env3.ts.update(0.001, 0.1);
  ok(env3.ts.domain === null, '領域 해제: 페이드아웃 후 완전 종료');

  // 조기 해제 — 수인 재시전 (복마어주자 재발동)
  const env4 = makeTechEnv({ charId: 'sukuna' });
  env4.ts.cast('shrine', {});
  for (let i = 0; i < 30; i++) env4.ts.update(0.001, 0.05);
  ok(env4.ts.domain && env4.ts.domain.type === 'shrine' && !env4.ts.domain.ending, '복마어주자: 재시전 전 활성');
  for (let i = 0; i < 6; i++) env4.ts.update(0.001, 0.1); // 0.5초 글로벌 딜레이 경과
  const recast = env4.ts.cast('shrine', {});
  ok(recast === true && env4.ts.lastCast && env4.ts.lastCast.earlyEnd === true, '복마어주자: 수인 재시전 → 조기 해제(earlyEnd)');
  ok(env4.ts.domain && env4.ts.domain.ending, '복마어주자: 재시전 즉시 종료 시작');
  for (let i = 0; i < 14; i++) env4.ts.update(0.001, 0.1);
  ok(env4.ts.domain === null, '복마어주자: 재시전 조기 해제 후 완전 종료');

  // 무량공처도 수인 재시전으로 조기 해제
  const env5 = makeTechEnv({ charId: 'gojo' });
  env5.ts.cast('void', {});
  for (let i = 0; i < 25; i++) env5.ts.update(0.001, 0.05);
  for (let i = 0; i < 6; i++) env5.ts.update(0.001, 0.1);
  const recast2 = env5.ts.cast('void', {});
  ok(recast2 === true && env5.ts.domain && env5.ts.domain.ending, '무량공처: 수인 재시전 → 조기 해제');
}

/* ================================================================== */
/* 7. 3D 자유 비행 (Player)                                            */
/* ================================================================== */
section('7. 3D 자유 비행 — 1.5m~48m · Pitch 포함 · 지붕 위 통과 · 도시 경계 ±65m');
{
  ok(FLIGHT_LIMITS.minY === 1.5 && FLIGHT_LIMITS.maxY === 48, `FLIGHT_LIMITS = 1.5~48m (실제 ${FLIGHT_LIMITS.minY}~${FLIGHT_LIMITS.maxY})`);
  ok(CITY_HALF === 65 && CITY_BOUNDS.minX === -65 && CITY_BOUNDS.maxX === 65, '도시 경계 ±65m 상수');

  // Node 용 최소 DOM 스텁 (Player 생성자 전용)
  const fakeCtx = () => ({
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData() {}, beginPath() {}, moveTo() {}, bezierCurveTo() {}, stroke() {},
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, clearRect() {},
    drawImage() {}, save() {}, restore() {}, translate() {}, scale() {}, measureText: () => ({ width: 40 }),
    fillText() {}, arc() {}, fill() {}
  });
  const fakeCanvas = () => ({ width: 1, height: 1, style: {}, addEventListener() {}, requestPointerLock() {}, getContext: fakeCtx });
  const prevDoc = globalThis.document, prevWin = globalThis.window;
  globalThis.document = {
    createElement: () => fakeCanvas(), addEventListener() {}, pointerLockElement: null, exitPointerLock() {}
  };
  globalThis.window = { addEventListener() {}, innerWidth: 1280, innerHeight: 720 };

  const ROOF = { minX: -6, maxX: 6, minZ: -24, maxZ: -10, top: 15 };
  const world = {
    resolveHorizontal(pos, radius, height, stepH) {
      if (pos.y + stepH >= ROOF.top - 0.001) return; // 지붕 위로 날아오르면 통과
      if (pos.y + height <= 0) return;
      const px = clamp(pos.x, ROOF.minX, ROOF.maxX), pz = clamp(pos.z, ROOF.minZ, ROOF.maxZ);
      const dx = pos.x - px, dz = pos.z - pz; const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) return;
      if (d2 > 1e-9) { const d = Math.sqrt(d2), push = radius - d; pos.x += (dx / d) * push; pos.z += (dz / d) * push; }
      else pos.z = ROOF.maxZ + radius;
    },
    ceilingAt() { return null; },
    probeFloor(x, z, feetY, stepH, radius) {
      const limit = feetY + stepH + 0.002;
      let best = -Infinity;
      if (limit >= -0.002) best = 0;
      if (x >= ROOF.minX && x <= ROOF.maxX && z >= ROOF.minZ && z <= ROOF.maxZ && ROOF.top <= limit && ROOF.top > best) best = ROOF.top;
      return best;
    }
  };
  const cam = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 2000);
  const canvas = fakeCanvas();
  const settings = { ...DEFAULT_SETTINGS };
  const p = new Player(cam, world, settings, canvas, { quality: { maxLights: 0 } });
  p.setControlEnabled(true);
  p.teleport(0, 8, 0, 0);
  ok(p.pos.y === 0, '비행 전 지면(y=0)');
  p.toggleFly();
  ok(p.flying === true && p.pos.y >= FLIGHT_LIMITS.minY, `비행 ON: 최소 고도 1.5m 로 상승 (y=${p.pos.y})`);

  // 상승 한계 48m
  p.setVertical(1);
  for (let i = 0; i < 140; i++) p.update(0.05, true);
  ok(near(p.pos.y, 48, 1e-6), `↑ 상승: 최대 고도 48m 에서 정지 (y=${p.pos.y.toFixed(2)})`);
  // 하강 한계 1.5m
  p.setVertical(-1);
  for (let i = 0; i < 200; i++) p.update(0.05, true);
  ok(near(p.pos.y, 1.5, 1e-6), `↓ 하강: 최소 고도 1.5m 에서 정지 (y=${p.pos.y.toFixed(2)})`);
  p.setVertical(0);

  // Pitch 포함 비행: 위를 보고 전진 → 상승 비행
  p.teleport(0, 30, 0, 20);
  p.toggleFly();
  p.pitch = 0.5;
  p.keys.add('KeyW');
  const y0 = p.pos.y, z0 = p.pos.z;
  for (let i = 0; i < 40; i++) p.update(0.05, true);
  ok(p.pos.y > y0 + 5, `Pitch 포함 비행: 위(0.5rad)를 보고 전진 → 상승 (y ${y0} → ${p.pos.y.toFixed(1)})`);
  ok(p.pos.z < z0 - 5, `Pitch 포함 비행: 전진 방향으로 이동 (z ${z0} → ${p.pos.z.toFixed(1)})`);
  // 아래를 보고 전진 → 하강 비행
  p.keys.clear();
  p.teleport(0, 30, 0, 30);
  p.toggleFly();
  p.pitch = -0.45;
  p.keys.add('KeyW');
  for (let i = 0; i < 25; i++) p.update(0.05, true);
  ok(p.pos.y < 28, `Pitch 포함 비행: 아래(-0.45rad)를 보고 전진 → 하강 (y=${p.pos.y.toFixed(1)})`);

  // 지붕 위 통과: 지상에서는 건물 벽에 막히고, 지붕(15m) 위로 날면 통과
  p.keys.clear(); p.setVertical(0); p.pitch = 0;
  p.teleport(0, -8, 0, 0);
  if (!p.flying) p.toggleFly();
  p.keys.add('KeyW');
  for (let i = 0; i < 30; i++) p.update(0.05, true); // y=1.5 로 벽에 막힘
  ok(p.pos.z > -9.7, `지상 비행: 건물 벽에 막힘 (z=${p.pos.z.toFixed(2)}, 벽면 z=-10)`);
  // 위로 상승해 지붕 위로
  p.setVertical(1);
  for (let i = 0; i < 60; i++) p.update(0.05, true);
  ok(p.pos.y > 16, `지붕 위로 상승 (y=${p.pos.y.toFixed(1)})`);
  p.setVertical(0);
  for (let i = 0; i < 40; i++) p.update(0.05, true);
  ok(p.pos.z < -24.5, `지붕 위 통과: 건물 지붕(top 15m) 위로 날아 지나감 (z=${p.pos.z.toFixed(1)} < -24.5)`);

  // 도시 경계 ±65m
  p.keys.clear(); p.pitch = 0; p.setVertical(0);
  p.teleport(0, 0, 0, 30);
  if (!p.flying) p.toggleFly();
  p.keys.add('KeyD'); // 오른쪽(+x)
  for (let i = 0; i < 200; i++) p.update(0.05, true);
  ok(near(p.pos.x, 65, 1e-6), `도시 경계: +x 65m 에서 정지 (x=${p.pos.x.toFixed(2)})`);
  p.keys.clear(); p.keys.add('KeyA');
  for (let i = 0; i < 400; i++) p.update(0.05, true);
  ok(near(p.pos.x, -65, 1e-6), `도시 경계: -x 65m 에서 정지 (x=${p.pos.x.toFixed(2)})`);

  // 키보드/터치 상승·하강 API
  p.setVertical(1); ok(p.verticalInput === 1, 'setVertical(1): 상승 입력');
  p.setVertical(-1); ok(p.verticalInput === -1, 'setVertical(-1): 하강 입력');
  p.setVertical(0);

  globalThis.document = prevDoc; globalThis.window = prevWin;
}

/* ================================================================== */
/* 8. 주령(보스) 가시성                                                 */
/* ================================================================== */
section('8. 주령/보스 가시성 — 몸체 메시 · visible · frustumCulled=false · FrontSide · y≥0 · 정면 시야 · minDist≥6.5m');
{
  ok(BOSS_MIN_DIST === 6.5, `BOSS_MIN_DIST === 6.5 (실제 ${BOSS_MIN_DIST})`);
  ok(BOSS_SPAWN_RANGE.min === 10 && BOSS_SPAWN_RANGE.max === 20, `소환 시야 거리 10~20m`);
  const scene = new THREE.Scene();
  const world = { hasGround: () => true, isFreeSpot: () => true };
  const destruction = { spawnRing() {}, spawnFlash() {}, spawnDust() {}, spawnGlow() {} };
  const audio = { portal() {}, hit() {}, bossShot() {}, boom() {}, collapse() {}, deflect() {} };
  const player = { pos: { x: 0, y: 0, z: 8 }, addShake() {}, applyImpulse() {} };
  const mgr = new BossManager({ scene, world, destruction, audio, player, techniquesRef: { current: null } });
  const origin = { x: 0, y: 1.66, z: 8 };
  const dir = { x: 0, y: -0.06, z: -1 }; // 소환 직후 시야 정면(수평 -Z)
  const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 1000);
  camera.position.set(0, 1.66, 8);
  camera.lookAt(0, 1.66, 0);
  camera.updateMatrixWorld(true);

  for (const typeId of ['cursed', 'mahoraga', 'phantom']) {
    mgr.removeAll();
    const boss = mgr.spawn(typeId, origin, dir, 1);
    ok(!!boss, `${typeId}: 소환됨`);
    if (!boss) continue;
    const pos = boss.group.position;
    const dist = Math.hypot(pos.x - origin.x, pos.z - origin.z);
    ok(dist >= BOSS_MIN_DIST, `${typeId}: 소환 거리 ${dist.toFixed(1)}m ≥ ${BOSS_MIN_DIST}m`);
    ok(dist >= BOSS_SPAWN_RANGE.min - 0.01 && dist <= BOSS_SPAWN_RANGE.max + 0.01, `${typeId}: 정면 10~20m 시야 중앙에 소환 (${dist.toFixed(1)}m)`);
    ok(pos.y >= 0, `${typeId}: 주령 y >= 0 (y=${pos.y})`);
    // 몸체 메시 검사
    let meshCount = 0, allVisible = true, allFrustum = false, allFront = true, matVisible = true, brightCount = 0, glowCount = 0;
    boss.group.traverse((o) => {
      if (!o.isMesh) return;
      meshCount++;
      if (o.visible !== true) allVisible = false;
      if (o.frustumCulled !== false) allFrustum = true;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        if (m.side !== THREE.FrontSide) allFront = false;
        if (m.visible === false) matVisible = false;
        if (!m.transparent && m.opacity !== undefined && m.opacity <= 0.2) matVisible = false;
        const col = m.color;
        if (col) {
          const lum = (col.r + col.g + col.b) / 3;
          if (lum >= 0.22) brightCount++;
        }
        if (m.emissiveIntensity >= 1.5) glowCount++;
      }
    });
    ok(meshCount >= 20, `${typeId}: 몸체 메시 ${meshCount}개 존재 (>= 20)`);
    ok(allVisible, `${typeId}: 모든 몸체 메시 visible === true`);
    ok(allFrustum === false, `${typeId}: 모든 몸체 메시 frustumCulled === false`);
    ok(allFront, `${typeId}: 모든 몸체 머티리얼 side === FrontSide`);
    ok(matVisible, `${typeId}: 머티리얼 투명/숨김 없음`);
    ok(brightCount >= 8, `${typeId}: 밝은 백골/진홍/보라 피부 메시 ${brightCount}개 (>= 8)`);
    ok(glowCount >= 3, `${typeId}: 발광 눈/뿔/코어 머티리얼 ${glowCount}개 (>= 3)`);
    // 카메라 정면 시야(NDC) 안에 들어오는지
    const chest = new THREE.Vector3(pos.x, pos.y + boss.body.position.y + (boss.chestY || 2.5) * 0.55, pos.z).project(camera);
    ok(Math.abs(chest.x) <= 0.6 && Math.abs(chest.y) <= 0.8 && chest.z < 1 && chest.z > -1, `${typeId}: 카메라 정면 시야 중앙에 보임 (NDC ${chest.x.toFixed(2)}, ${chest.y.toFixed(2)})`);
    ok(boss.body.visible === true, `${typeId}: body 그룹 visible === true`);
  }

  // 플레이어가 바짝 붙어도 minDist 6.5m 유지 (뒤로 물러남) + y>=0
  mgr.removeAll();
  const b = mgr.spawn('cursed', origin, dir, 1);
  const pp = { pos: { x: b.group.position.x, y: 0, z: b.group.position.z + 2 }, addShake() {}, applyImpulse() {} };
  mgr.player = pp;
  for (let i = 0; i < 30; i++) mgr.update(0.1, pp.pos);
  const dAfter = Math.hypot(b.group.position.x - pp.pos.x, b.group.position.z - pp.pos.z);
  ok(dAfter >= BOSS_MIN_DIST - 0.05, `바짝 붙어도 최소 거리 유지: ${dAfter.toFixed(2)}m ≥ ${BOSS_MIN_DIST}m`);
  ok(b.group.position.y >= 0, '이동 중에도 y >= 0');
  // 강제로 y 를 음수로 만들어도 다음 업데이트에서 0 이상으로 복귀
  b.group.position.y = -3;
  mgr.update(0.05, pp.pos);
  ok(b.group.position.y >= 0, 'y 음수 방지: 업데이트 후 y >= 0');

  // 마릿수 대형 1/3/5/10 모두 minDist 이상 + 원형 간격 유지
  for (const n of [1, 3, 5, 10]) {
    mgr.removeAll();
    mgr.player = player;
    const res = mgr.spawn('cursed', origin, dir, n);
    ok(mgr.bosses.length === n, `spawn(cursed, count=${n}) → ${n}마리 (실제 ${mgr.bosses.length})`);
    ok(n === 1 ? !!(res && res.id) : (Array.isArray(res) && res.length === n), `spawn(count=${n}) 반환값 형태`);
    ok(mgr.bosses.every((bb) => Math.hypot(bb.group.position.x - origin.x, bb.group.position.z - origin.z) >= BOSS_MIN_DIST - 0.01), `count=${n}: 모든 주령이 최소 ${BOSS_MIN_DIST}m 이상`);
  }
  mgr.removeAll();
  ok(mgr.bosses.length === 0, '전체 제거 → 0마리');
  const offs = formationOffsets(10, 8);
  ok(offs.length === 10, 'formationOffsets(10) 유지');

  // 보스 종류 정의 확인
  ok(BOSS_TYPES.cursed && BOSS_TYPES.mahoraga && BOSS_TYPES.phantom, '주령 3종 데이터 유지');
}

/* ================================================================== */
/* 9. rawDt 쿨다운/잔상 정상 소멸 + 모든 기술 3회 연속 발동               */
/* ================================================================== */
section('9. rawDt — 슬로모션/히트스톱 중에도 쿨다운·잔상 고착 없음 · 전 기술 3회 연속 발동');
{
  ok(GLOBAL_TECH_DELAY === 0.5, 'GLOBAL_TECH_DELAY === 0.5초 유지');
  ok(Object.values(TECH_COOLDOWN_SEC).every((v) => Number.isFinite(v) && v > 0 && v < 1), '기술별 쿨다운은 모두 1초 미만의 초(second) 단위 숫자');
  ok(Object.keys(TECH_COOLDOWN_SEC).length === 10, '기술 10개 모두 쿨다운 정의');
  // CastGate 는 ms 단위
  const gate = new CastGate();
  ok(gate.delayMs === 500, 'CastGate 내부 단위 ms (500)');
  ok(gate.tryCast(1000) === true && gate.tryCast(1400) === false && gate.tryCast(1550) === true, 'CastGate: 0.4초 차단 · 0.55초 허용');

  // 히트스톱/슬로모션 시나리오: dt=0.0001, rawDt=0.02~0.5
  const env = makeTechEnv({ charId: 'sukuna', rayHitDist: 25 });
  ok(env.ts.cast('dismantle', { angle: 0 }) === true, 'rawDt: 첫 발동(clock 0) 허용');
  ok(env.ts.cast('dismantle', { angle: 0 }) === false, 'rawDt: 같은 시각 재호출 차단 (0.5초 딜레이)');
  // dt 는 거의 0 인데 rawDt 0.5초 경과 → 쿨다운 해제
  env.ts.update(0.0001, 0.5);
  ok(env.ts.cast('dismantle', { angle: 0 }) === true, 'rawDt: dt=0 슬로모션 중에도 rawDt 0.5초 경과 → 재발동 허용');
  env.ts.update(0.0001, 0.5);
  ok(env.ts.cast('dismantle', { angle: 0 }) === true, 'rawDt: 3회 연속 발동 성공');
  ok(env.ts.clock >= 1.0, `rawDt: 실시간 시계(clock)가 dt 와 무관하게 진행 (${env.ts.clock.toFixed(2)}s)`);

  // 잔상(이펙트)이 dt=0 히트스톱 중에도 rawDt 로 수명이 흘러 정상 소멸 (고착 없음)
  const env2 = makeTechEnv({ charId: 'gojo', rayHitDist: 20 });
  env2.ts.cast('red', {});
  ok(env2.ts.effects.length >= 1, '이펙트 생성됨(혁)');
  env2.ts.update(0.0001, 1.0); // 히트스톱(dt≈0) + 실시간 1초
  ok(env2.ts.effects.length === 0, `히트스톱 중에도 잔상 정상 소멸 (남은 effects ${env2.ts.effects.length})`);
  const env3 = makeTechEnv({ charId: 'sukuna', rayHitDist: 20 });
  env3.ts.cast('space', { angle: 0 });
  env3.ts.update(0.0001, 1.2);
  ok(env3.ts.effects.length === 0 && env3.ts.timers.length === 0, '히트스톱 중에도 공간참 잔상·타이머 정상 소멸');

  // 모든 기술 3회 연속 발동 (1회 사용 후 잠기는 버그 없음)
  const allIds = [
    ['gojo', 'infinity'], ['gojo', 'blue'], ['gojo', 'red'], ['gojo', 'purple'],
    ['sukuna', 'dismantle'], ['sukuna', 'cleave'], ['sukuna', 'space'], ['sukuna', 'fuga']
  ];
  for (const [charId, techId] of allIds) {
    const e2 = makeTechEnv({ charId, rayHitDist: 20 });
    let count = 0;
    for (let k = 0; k < 3; k++) {
      if (e2.ts.cast(techId, { angle: 0 })) count++;
      e2.ts.update(0.01, 0.55); // 다음 발동까지 실시간 0.55초
    }
    ok(count === 3, `${techId}: 0.55초 간격으로 3회 연속 발동 (${count}/3)`);
  }
  // 영역전개 계열도 조기 해제 후 재전개 3회 가능
  const envD = makeTechEnv({ charId: 'sukuna' });
  let domainCasts = 0;
  for (let k = 0; k < 3; k++) {
    if (envD.ts.cast('shrine', {})) domainCasts++;
    for (let i = 0; i < 30; i++) envD.ts.update(0.01, 0.05); // 1.5초 → 영역 개방
    for (let i = 0; i < 12; i++) envD.ts.update(0.01, 0.05); // 0.6초 → 딜레이 해제
    if (envD.ts.domain) envD.ts.endDomain();
    for (let i = 0; i < 25; i++) envD.ts.update(0.01, 0.05); // 페이드 완료
  }
  ok(domainCasts === 3 && envD.ts.domain === null, `복마어주자: 전개→조기해제 3회 반복 가능 (${domainCasts}/3)`);
}

/* ================================================================== */
/* 10. 구조 검사 (버전 · 캐시 · UI · 문서)                                */
/* ================================================================== */
section('10. 구조 검사 — sw.js ja-v4.1.0 · package 4.1.0 · UI 버튼 · 문서');
{
  const swSrc = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  ok(/CACHE_VERSION = 'ja-v4\.1\.0'/.test(swSrc), 'sw.js: CACHE_VERSION = ja-v4.1.0');
  ok(/RUNTIME_CACHE = 'ja-runtime-v4\.1\.0'/.test(swSrc), 'sw.js: RUNTIME_CACHE 분리 (ja-runtime-v4.1.0)');
  ok(/APP_SHELL\s*=\s*\[/.test(swSrc) && /APP_SHELL/.test(swSrc), 'sw.js: APP_SHELL 목록 유지');

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  ok(pkg.version === '4.1.0', `package.json version 4.1.0 (실제 ${pkg.version})`);
  ok(/test-v4\.mjs/.test(pkg.scripts.test), 'package.json test → test-v4.mjs');

  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  ok(/id="btn-domain-end"[^>]*>領域 해제</.test(html), 'index.html: 領域 해제 버튼');
  ok(/id="btn-up"[^>]*>↑ 상승</.test(html) && /id="btn-down"[^>]*>↓ 하강</.test(html), 'index.html: ↑ 상승 / ↓ 하강 터치 버튼');
  ok(/id="fly-vert"/.test(html) && /id="btn-fly"/.test(html), 'index.html: 비행 토글 + 상승/하강 묶음');
  ok(/boss-count-tpl/.test(html) && /data-boss-count="1"[\s\S]*data-boss-count="10"/.test(html), 'index.html: 주령 마릿수 1/3/5/10 선택 유지');
  const htmlNoMeta = html.replace(/<meta[^>]*>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  ok(!/체력바|경험치|레벨|점수|퀘스트|승패/.test(htmlNoMeta), 'index.html: 금지 HUD 요소 없음');

  const css = readFileSync(join(ROOT, 'styles.css'), 'utf8');
  ok(/#btn-domain-end/.test(css) && /\.vert-btn/.test(css), 'styles.css: 領域 해제 버튼 · 상승/하강 버튼 스타일');
  ok(/#cam-preview\s*\{[^}]*left:[^}]*top:/.test(css), 'styles.css: 미러 카메라 프리뷰 좌상단 (조이스틱과 겹치지 않음)');

  const mainSrc = readFileSync(join(ROOT, 'js/main.js'), 'utf8');
  ok(/techniques\.update\(dt, rawDt\)/.test(mainSrc), 'main.js: techniques.update(dt, rawDt) 실시간 rawDt 전달');
  ok(/const rawDt = Math\.min\(dt, 0\.25\)/.test(mainSrc), 'main.js: rawDt 클램프(탭 전환 폭주 방지)');
  ok(/techniques\.endDomain\(\)/.test(mainSrc) && /btn-domain-end/.test(mainSrc), 'main.js: 領域 해제 버튼 → techniques.endDomain()');
  ok(/dockLabel/.test(mainSrc) && /t\.glyph \|\| t\.kanji/.test(mainSrc), 'main.js: 터치 도크 버튼에 dockLabel(개 開 등) 표시');
  ok(!/cooldown|쿨타임/.test(mainSrc.replace(/\/\*[\s\S]*?\*\//g, '')), 'main.js: 쿨타임/딜레이 표시 UI 없음');

  const techSrc = readFileSync(join(ROOT, 'js/engine/techniques.js'), 'utf8');
  ok(/export const DOMAIN_DURATION = 12\.0/.test(techSrc), 'techniques.js: DOMAIN_DURATION = 12.0');
  ok(/export const MAX_RANGE = 1000/.test(techSrc), 'techniques.js: MAX_RANGE = 1000');
  ok(/getWorldDirection/.test(techSrc) && /_centerAim\(/.test(techSrc), 'techniques.js: 정중앙 조준(camera.getWorldDirection) 사용');
  ok(!/1200/.test(techSrc), 'techniques.js: 1,200m 정리 한계 제거 (1000m)');
  ok(/_cast_space\(/.test(techSrc) && /spaceSlash|kind: 'space'/.test(techSrc), 'techniques.js: 공간참(空) 구현');
  ok(/_pillarCount/.test(techSrc) && /fugaBlast/.test(techSrc) && /fugaDraw/.test(techSrc), 'techniques.js: 개(開) 거대 불기둥 + 활시위/폭발 사운드 연결');
  ok(/update\(dt, rawDt\)/.test(techSrc) && /const RDT/.test(techSrc), 'techniques.js: update(dt, rawDt) 실시간 기준');
  const techNoComments = techSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(!/cooldownBar|cooldown-bar|cooldownText/.test(techNoComments), 'techniques.js: 쿨타임 UI 없음');

  const handSrc = readFileSync(join(ROOT, 'js/engine/handTracking.js'), 'utf8');
  ok(/개 준비 — 당겨서 발사!/.test(handSrc), 'handTracking.js: 2손 감지 시 "개 준비 — 당겨서 발사!" 문구');
  ok(/dismantleHold: 140/.test(handSrc) && /cleaveCooldown: 380/.test(handSrc) && /fugaPullDist: 0\.08/.test(handSrc), 'handTracking.js: 해 0.14s · 팔 0.38s 쿨다운 · 개 0.08 관대 임계값');
  ok(/aframeWristMin: 0\.10/.test(handSrc) && /aframeWristMax: 0\.78/.test(handSrc) && /aframeTipMax: 0\.18/.test(handSrc) && /aframeTriangleRatio: 1\.35/.test(handSrc) && /shrineHold: 350/.test(handSrc), 'handTracking.js: 복마어주자 A-프레임 조건 (0.10~0.78 · tip≤0.18 · ×1.35 · 0.35s)');
  ok(/spaceSwipeDist: 0\.12/.test(handSrc) && /spaceCooldown: 600/.test(handSrc), 'handTracking.js: 공간참 스와이프 임계값');
  ok(/vSpreadMin: 0\.55/.test(handSrc) && /vSpread, isV: vSign/.test(handSrc), 'handTracking.js: v4.1 공간참 V자(vSpread ≥ 0.55) 분류');
  ok(/공간참 준비 — V로 긋기!/.test(handSrc) && /spaceVPreviewHold: 250/.test(handSrc) && /spaceAimPreview/.test(handSrc), 'handTracking.js: V 0.25초+ 준비 문구 + 조준선 미리보기');
  ok(/shrineFugaSuppressMs: 1200/.test(handSrc) && /shrineFugaSuppressUntil/.test(handSrc) && /aframeTipLoose: 0\.24/.test(handSrc) && /aframeLooseRatio: 1\.2/.test(handSrc), 'handTracking.js: v4.1 복마어주자↔개 오발 차단(A-프레임 느슨 기하 + 1.2초 억제)');
  ok(/redGrowRatio: 1\.24/.test(handSrc) && /redCooldown: 380/.test(handSrc) && /redMotionWindow: 450/.test(handSrc), 'handTracking.js: v4.1 고죠 혁 — 정면 전진 찌름 1.24x/0.45초 · 0.38초 쿨다운');
  ok(/openFistWindow: 450/.test(handSrc) && /blueCooldown: 380/.test(handSrc) && /isClenchS/.test(handSrc), 'handTracking.js: v4.1 고죠 창 — 편 손바닥→주먹 쥐기 0.45초 · 0.38초 쿨다운');
  ok(/purpleWideDist: 0\.25/.test(handSrc) && /purpleGatherDrop: 0\.12/.test(handSrc) && /purpleReadyMs: 3000/.test(handSrc) && /허식 자 준비 — 정면 발사!/.test(handSrc) && /purpleReleaseSep: 0\.10/.test(handSrc), 'handTracking.js: v4.1 고죠 허식 자 — 양손 벌림→모음→purpleReady 3.0초→뻗기/유지/벌리기 발사');
  ok(/voidCrossHold: 350/.test(handSrc) && /voidCrossGap: 0\.30/.test(handSrc) && /crossedX/.test(handSrc), 'handTracking.js: v4.1 고죠 무량공처 — 검지·중지 교차 0.35초');
  ok(/isFugaAnchor/.test(handSrc) && /isTentHand/.test(handSrc), 'handTracking.js: 관대한 anchor/A-프레임 텐트 헬퍼');
  ok(/infinityHold: 350/.test(handSrc) && /pointReadyHold: 180/.test(handSrc) && /voidHold: 450/.test(handSrc), 'handTracking.js: 고죠 v3 타이밍 유지');

  const bossSrc = readFileSync(join(ROOT, 'js/engine/boss.js'), 'utf8');
  ok(/BOSS_MIN_DIST = 6\.5/.test(bossSrc) && /BOSS_SPAWN_RANGE = \{ min: 10, max: 20 \}/.test(bossSrc), 'boss.js: BOSS_MIN_DIST 6.5m · 소환 거리 10~20m');
  ok(/frustumCulled = false/.test(bossSrc) && /side: THREE\.FrontSide/.test(bossSrc), 'boss.js: frustumCulled=false + FrontSide 머티리얼');
  ok(/group\.position\.y < 0\) this\.group\.position\.y = 0/.test(bossSrc), 'boss.js: y >= 0 강제');
  ok(/if \(dist < BOSS_MIN_DIST\)/.test(bossSrc), 'boss.js: 최소 거리 유지 로직');

  const playerSrc = readFileSync(join(ROOT, 'js/engine/player.js'), 'utf8');
  ok(/export const CITY_HALF = 65/.test(playerSrc) && /export const FLIGHT_LIMITS = \{ minY: 1\.5, maxY: 48 \}/.test(playerSrc), 'player.js: 도시 경계 ±65m · 비행 1.5~48m');
  ok(/this\.flying[\s\S]{0,300}FLIGHT_LIMITS\.maxY/.test(playerSrc), 'player.js: 비행 고도 상한 적용');
  ok(/const cfx = -sy \* cp, cfy = sp, cfz = -cy \* cp/.test(playerSrc), 'player.js: 시선 방향(Pitch 포함) 3D 비행 유지');

  const audioSrc = readFileSync(join(ROOT, 'js/engine/audio.js'), 'utf8');
  ok(/case 'space': this\._space\(\)/.test(audioSrc) && /fugaDraw\(\)/.test(audioSrc) && /fugaBlast\(\)/.test(audioSrc), 'audio.js: 공간참(_space) · 개 활시위(fugaDraw) · 폭발(fugaBlast) 사운드');

  const readme = readFileSync(join(ROOT, 'README_KO.md'), 'utf8');
  ok(/v4\.1\.0/.test(readme) && /공간참/.test(readme) && /12\.0초|12초/.test(readme) && /3D 자유 비행/.test(readme), 'README_KO.md: v4.1.0 변경 내역(공간참 V자·실영상 수인·오발 차단)');
  ok(/개 開/.test(readme) && /푸가 · 開/.test(readme) && /개 준비 — 당겨서 발사/.test(readme), 'README_KO.md: 개(開·푸가) 수인·문구 설명');
  ok(/브이\(V\)|V\(브이\)|V자/.test(readme) && /공간참 준비 — V로 긋기/.test(readme), 'README_KO.md: 공간참 V자 만들고 긋기 + 준비 문구');
  ok(/허식 자 준비 — 정면 발사/.test(readme) && /Crossed fingers|교차/.test(readme) && /shrineFugaSuppressMs|1\.2초/.test(readme), 'README_KO.md: 고죠 실영상 4종 + 복마어주자 개 오발 차단 설명');
}

console.log(`\n결과: ${fail === 0 ? '✅ 통과' : '❌ 실패'} (검사 ${pass + fail}건, 실패 ${fail}건)`);
process.exit(fail === 0 ? 0 : 1);
