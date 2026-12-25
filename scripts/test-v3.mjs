#!/usr/bin/env node
/*
 * JUJUTSU: AWAKENING v3.0.0 — 단위 검사 (npm test)
 * ------------------------------------------------------------------
 *  1) 레이캐스트 수학: rayAABB / raySphere / 첫 충돌 선택 (사거리 무제한 판정)
 *  2) 주령 소멸 판정: 누적 피격 · 치명타 → 완전 소멸 (재조립 없음)
 *  3) 수인 9종 엄격 상태머신 (v3):
 *     - 고죠: 무하한(양손 활짝 0.35초) · 창(편 손→주먹) · 혁(검지 READY→급찌르기) ·
 *             허식 자(핀치→0.25초 딴 스냅) · 무량공처(교차 0.45초)
 *     - 스쿠나: 해(검지 빠른 직선 긋기) · 팔(손바닥 가리키기) · 개(3손가락 2단계 차지→펴기) ·
 *               복마어주자(양손 중지·약지 합장 0.4초)
 *     - 오발 방지: 혁 · 허식 자 · 개 · 해는 유지/느린 흔들림/불완전 포즈에서 절대 발동 안 됨
 *     - 수인 9종 상호 배타: 각 수인 샘플이 다른 수인으로 오분류되지 않음
 *  4) 기술 간 글로벌 0.5초(500ms) 딜레이 (CastGate: 0.1초 차단 · 0.55초 허용)
 *  5) 보스 N마리 소환 (1/3/5/10) — formationOffsets + 실제 BossManager.spawn (원형 대형 간격)
 *  6) 실사풍 개선 항목 구조 검사 (조명 프리셋 황혼/밤/주간 · 다면체 파편 · 가로수 잎 클러스터 ·
 *     유기적 보스 모델 · 원작 고증 데이터 필드 castBanner/sixEyesFlash · 캐시 v3)
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as THREE from '../js/vendor/three.js';
import { rayAABB, raySphere, pickNearest } from '../js/engine/raycast.js';
import { createBossCombatState, applyBossHit, BOSS_MAX_HP } from '../js/engine/combat.js';
import { classifyHand, GestureEngine, GESTURE_TUNING } from '../js/engine/handTracking.js';
import { CHARACTERS, GESTURE_LIBRARY, getTechnique, DEFAULT_SETTINGS } from '../js/config/characters.js';
import { CastGate, GLOBAL_TECH_DELAY, TechniqueSystem } from '../js/engine/techniques.js';
import { LIGHTING_PRESETS } from '../js/engine/renderer.js';
import { BossManager, formationOffsets, BOSS_MAX_COUNT } from '../js/engine/boss.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; }
  else { fail++; console.error('  ✗ ' + msg); }
}
function section(t) { console.log('\n■ ' + t); }
function near(a, b, eps = 1e-4) { return Math.abs(a - b) <= eps; }

/* ================================================================== */
/* 1. 레이캐스트 — 사거리 무제한 판정                                     */
/* ================================================================== */
section('1. 레이캐스트 (무제한 사거리 판정)');
{
  const t = rayAABB(0, 2, 0, 0, 0, 1, -5, 0, 50, 5, 10, 56);
  ok(near(t, 50), `rayAABB 정면 충돌 t=50 (실제 ${t})`);
  ok(rayAABB(20, 2, 0, 0, 0, 1, -5, 0, 50, 5, 10, 56) === -1, 'rayAABB 미스 → -1');
  ok(rayAABB(0, 2, 0, 0, 0.4, 0.9, -5, 0, 50, 5, 10, 56) === -1, 'rayAABB 하늘 방향 → 미스');
  ok(rayAABB(0, 5, 52, 0, 0, 1, -5, 0, 50, 5, 10, 56) === 0, 'rayAABB 내부 시작 → 0');
  const ts = raySphere(0, 2, 0, 0, 0, 1, 0, 2, 100, 3);
  ok(near(ts, 97), `raySphere t=97 (실제 ${ts})`);
  ok(raySphere(0, 2, 0, 0, 0, 1, 50, 2, 100, 3) === -1, 'raySphere 미스 → -1');
  const best = pickNearest([{ t: 800, id: 'far' }, { t: 42, id: 'near' }, { t: 2000, id: 'beyond' }].map((c) => ({ ...c })), 1200);
  ok(best && best.id === 'near', 'pickNearest: 가장 가까운 충돌 지점 선택');
  ok(pickNearest([{ t: 1300 }], 1200) === null, 'pickNearest: 1,200m 밖(하늘)은 정리 대상 → null');
}

/* ================================================================== */
/* 2. 주령 소멸 판정                                                    */
/* ================================================================== */
section('2. 주령 소멸 판정 (내부 수치 · 표시 없음)');
{
  const s = createBossCombatState();
  ok(s.maxHp === BOSS_MAX_HP, '초기 내부 수치 생성');
  const r1 = applyBossHit(s, { kind: 'cut', force: 14 });
  ok(!r1.dead && s.hp > 0 && s.hp < BOSS_MAX_HP, `해 1회: 생존 (hp ${s.hp.toFixed(1)})`);
  let dead = false, steps = 0;
  while (!dead && steps < 20) { dead = applyBossHit(s, { kind: 'cut', force: 14 }).dead; steps++; }
  ok(dead && s.hp === 0 && steps <= 4, `해 누적 ${steps + 1}회 → 완전 소멸`);
  for (const [kind, force] of [['void', 0], ['shrine', 16], ['purple', 22], ['fireball', 30], ['blast', 34]]) {
    const st = createBossCombatState();
    const r = applyBossHit(st, { kind, force });
    ok(r.dead && r.lethal, `${kind}(force ${force}) → 즉시 완전 소멸 판정`);
  }
  const s2 = createBossCombatState();
  ok(!applyBossHit(s2, { kind: 'implode', force: 18 }).dead, '창(implode) 1회는 생존');
  ok(applyBossHit(s2, { kind: 'implode', force: 18 }).dead === false && applyBossHit(s2, { kind: 'implode', force: 18 }).dead === true, '창 3회 누적 → 소멸');

  const bossSrc = readFileSync(join(ROOT, 'js/engine/boss.js'), 'utf8');
  ok(/if \(!this\.alive \|\| this\.dying\) return;/.test(bossSrc), 'Boss.applyHit: 소멸(dying) 후 재타격 무시');
  ok(/die\(dir, info = \{\}\)/.test(bossSrc) && /removeBoss\(this, true\)/.test(bossSrc), 'Boss.die() → 씬에서 완전 제거(removeBoss)');
  ok(!/startShatter|_restoreParts|shard reassembl/.test(bossSrc) && !/this\.shatterT/.test(bossSrc), 'v1 재조립 로직 제거됨');
  const bossNoComments = bossSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(!/hpBar|healthBar|damageNumber|점수\s*표시|승패\s*화면/.test(bossNoComments), '체력바·데미지 숫자·점수·승패 UI 없음');
}

/* ================================================================== */
/* 3. 수인 9종 엄격 상태머신 — 손 랜드마크 합성으로 실제 검증               */
/* ================================================================== */
section('3. 수인 9종 상태머신 (v3 엄격 규칙)');

const FINGER = {
  index: { mcp: [5, -0.035, 0.70], pip: [6, -0.035, 0.64], dip: [7, -0.035, 0.58], tip: [8, -0.035, 0.51], curlTip: [8, -0.035, 0.66] },
  middle: { mcp: [9, 0.0, 0.69], pip: [10, 0.0, 0.62], dip: [11, 0.0, 0.55], tip: [12, 0.0, 0.47], curlTip: [12, 0.0, 0.65] },
  ring: { mcp: [13, 0.035, 0.70], pip: [14, 0.035, 0.64], dip: [15, 0.035, 0.58], tip: [16, 0.035, 0.50], curlTip: [16, 0.035, 0.65] },
  pinky: { mcp: [17, 0.065, 0.72], pip: [18, 0.065, 0.66], dip: [19, 0.065, 0.60], tip: [20, 0.065, 0.53], curlTip: [20, 0.065, 0.67] }
};

/** 손 하나(21 랜드마크) 합성. fingers: {index:true/false...}, thumbExt, scale(카메라 접근=커짐), shift, override(좌표 덮어쓰기) */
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

/* ---- 포즈 프리셋 ---- */
const OPEN = { fingers: { index: true, middle: true, ring: true, pinky: true }, thumbExt: true };
const FIST = { fingers: { index: false, middle: false, ring: false, pinky: false }, thumbExt: false };
const POINT = { fingers: { index: true, middle: false, ring: false, pinky: false }, thumbExt: false };
const THREE_H = { fingers: { index: true, middle: true, ring: false, pinky: false }, thumbExt: true };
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
const TWO_MR = [{ ...MR, cx: 0.47, handedness: 'Left' }, { ...MR, cx: 0.53, handedness: 'Right' }];

/* ---- ① 고죠 무하한: 양손 모두 5손가락 확실히 폄 + 정면 + 0.35초 유지 ---- */
{
  const e = new GestureEngine('gojo');
  let ev = frames(e, TWO_OPEN, nextT(6)); // 270ms < 350ms
  ok(!ev.some((x) => x.techId === 'infinity'), '무하한: 0.35초 전에는 발동 안 함');
  ev = frames(e, TWO_OPEN, nextT(3)); // 누적 405ms
  ok(ev.filter((x) => x.techId === 'infinity').length === 1, '무하한: 양손 활짝 0.35초 유지 → 1회 발동');
  ev = frames(e, TWO_OPEN, nextT(3));
  ok(!ev.some((x) => x.techId === 'infinity'), '무하한: 유지 중 재발동 없음');
  ev = frames(e, [], nextT(3));
  ev = frames(e, TWO_OPEN, nextT(9));
  ok(ev.some((x) => x.techId === 'infinity'), '무하한: 손을 풀고 다시 유지하면 재발동');

  // 한 손만 펴면 절대 발동 금지
  const e1 = new GestureEngine('gojo');
  ev = frames(e1, [OPEN], nextT(12));
  ok(!ev.some((x) => x.techId === 'infinity'), '무하한: 한 손만 펴면 절대 발동 안 함');
  // 두 손이 겹치면 금지
  const e2 = new GestureEngine('gojo');
  ev = frames(e2, [{ ...OPEN, cx: 0.50, handedness: 'Left' }, { ...OPEN, cx: 0.52, handedness: 'Right' }], nextT(12));
  ok(!ev.some((x) => x.techId === 'infinity'), '무하한: 두 손이 겹치면 절대 발동 안 함');
}

/* ---- ② 고죠 창: 5손가락 확실히 편 상태 유지 → 주먹 전환 순간만 ---- */
{
  const e = new GestureEngine('gojo');
  let ev = frames(e, [OPEN], nextT(2));
  ok(!ev.some((x) => x.techId === 'blue'), '창: 손바닥만 편 상태에서는 발동 안 함');
  ev = frames(e, [FIST], nextT(1));
  ok(ev.some((x) => x.techId === 'blue'), '창: 편 손 → 주먹 전환 순간 발동');
  // 어중간한 손(손가락 3개만 폄) → 주먹은 무시
  frames(e, [], nextT(2));
  const half = { fingers: { index: true, middle: true, ring: true, pinky: false }, thumbExt: false };
  frames(e, [half], nextT(3));
  ev = frames(e, [FIST], nextT(1));
  ok(!ev.some((x) => x.techId === 'blue'), '창: 어중간한 손 → 주먹은 발동 안 함');
  // 시간 초과(800ms) 후 주먹 → 무시
  frames(e, [], nextT(2));
  frames(e, [OPEN], nextT(20)); // 900ms
  ev = frames(e, [FIST], nextT(1));
  ok(!ev.some((x) => x.techId === 'blue'), '창: 편 손 유지가 0.8초를 넘으면 주먹 전환 무시');
  // 다시 정상 전환 → 발동
  frames(e, [], nextT(2));
  frames(e, [OPEN], nextT(2));
  ev = frames(e, [FIST], nextT(1));
  ok(ev.some((x) => x.techId === 'blue'), '창: 재전환 시 즉시 재발동');
  // 무하한(양손 활짝) 중에는 창 비활성
  const e2 = new GestureEngine('gojo');
  frames(e2, TWO_OPEN, nextT(3));
  ev = frames(e2, [TWO_OPEN[0], FIST], nextT(1));
  ok(!ev.some((x) => x.techId === 'blue'), '창: 양손 무하한 조건에선 비활성화(오발 방지)');
}

/* ---- ③ 고죠 혁: 검지 1개 READY → 급찌르기만. 느린 이동·유지는 절대 X ---- */
{
  const e = new GestureEngine('gojo');
  let ev = frames(e, [POINT], nextT(2));
  ok(!ev.some((x) => x.techId === 'red'), '혁: 검지 세운 초기에는 발동 안 함');
  ev = frames(e, [POINT], nextT(4)); // 누적 270ms → READY
  ok(!ev.some((x) => x.techId === 'red'), '혁: READY 유지 중에는 발동 안 함');
  ok(e.label.includes('조준: 혁'), `혁: 프리뷰 상태 문구 "조준: 혁 (찌르면 발사)" (실제: ${e.label})`);
  // 느린 접근 (프레임마다 1%씩, 10프레임) → 발동 금지
  const slow = [];
  for (let i = 1; i <= 10; i++) slow.push(frames(e, [{ ...POINT, scale: 1 + i * 0.01 }], nextT(1)));
  ev = slow.flat();
  ok(!ev.some((x) => x.techId === 'red'), '혁: 느리게 다가가면 절대 발동 안 함');
  // 급찌르기 (한 프레임에 1.10 → 1.32) → 발동
  ev = frames(e, [{ ...POINT, scale: 1.32 }], nextT(1));
  ok(ev.some((x) => x.techId === 'red'), '혁: READY 후 급찌르기(크기 급증) → 발동');
  ev = frames(e, [{ ...POINT, scale: 1.32 }], nextT(3));
  ok(!ev.some((x) => x.techId === 'red'), '혁: 한 번 찌르면 다시 풀기 전까지 재발동 없음');
  // 풀고 다시 → 재발동
  frames(e, [], nextT(2));
  frames(e, [POINT], nextT(6));
  ev = frames(e, [{ ...POINT, scale: 1.24 }], nextT(1));
  ok(ev.some((x) => x.techId === 'red'), '혁: 재무장 후 다시 발동');
  // 준비 없이(짧은 유지) 급찌르기 → 금지
  const e2 = new GestureEngine('gojo');
  frames(e2, [POINT], nextT(1));
  ev = frames(e2, [{ ...POINT, scale: 1.3 }], nextT(1));
  ok(!ev.some((x) => x.techId === 'red'), '혁: READY 전 급찌르기는 발동 안 함');
  // 핀치(허식 자 준비) 중 급찌르기 → 혁 오발 금지
  const e3 = new GestureEngine('gojo');
  frames(e3, [PINCH], nextT(6));
  ev = frames(e3, [{ ...PINCH, scale: 1.3 }], nextT(1));
  ok(!ev.some((x) => x.techId === 'red'), '혁: 핀치(허식 자) 자세 중에는 혁으로 오발되지 않음');
}

/* ---- ④ 고죠 허식 자: 핀치 유지 → 0.25초 안에 큰 거리·속도로 튕김만 ---- */
{
  const e = new GestureEngine('gojo');
  let ev = frames(e, [PINCH], nextT(3));
  ok(!ev.some((x) => x.techId === 'purple') && !ev.some((x) => x.techId === 'void'), '허식 자: 핀치 유지 상태에서는 아직 발동 안 함');
  ok(e.label.includes('허식 자'), `허식 자: 프리뷰 상태 문구 표시 (실제: ${e.label})`);
  // 0.25초 지난 뒤에 손을 펴면 → 발동 금지
  frames(e, [THREE_H], nextT(7)); // 315ms > 250ms
  ev = frames(e, [OPEN], nextT(1));
  ok(!ev.some((x) => x.techId === 'purple'), '허식 자: 핀치 후 0.25초를 넘겨 손을 펴면 절대 발동 안 함');
  // 핀치 → 즉시 스냅(three) → 발동
  frames(e, [], nextT(2));
  frames(e, [PINCH], nextT(3));
  ev = frames(e, [THREE_H], nextT(1));
  ok(ev.some((x) => x.techId === 'purple'), '허식 자: 핀치 → 0.25초 안 스냅 → 발동');
  ok(!ev.some((x) => x.techId === 'void'), '허식 자: 스냅 순간 무량공처 오발 없음');
  // 핀치 없이 손을 흔들거나 펴기 → 금지
  const e2 = new GestureEngine('gojo');
  let ev2 = frames(e2, [OPEN], nextT(3));
  ev2 = ev2.concat(frames(e2, [THREE_H], nextT(3)), frames(e2, [OPEN], nextT(3)));
  ok(!ev2.some((x) => x.techId === 'purple'), '허식 자: 핀치 없이 손을 펴고 흔들어도 절대 발동 안 함');
  // 천천히 벌리기 (거리 속도 미달) → 금지: 핀치 → 4프레임에 걸쳐 조금씩 벌어짐
  const e3 = new GestureEngine('gojo');
  frames(e3, [PINCH], nextT(3));
  const mid1 = { ...PINCH, override: { ...PINCH.override, 12: [0.48, 0.69] } }; // 중지가 조금 펴짐
  const mid2 = { ...PINCH, override: { ...PINCH.override, 12: [0.49, 0.60] } };
  let ev3 = frames(e3, [mid1], nextT(3));
  ev3 = ev3.concat(frames(e3, [mid2], nextT(3)));
  ok(!ev3.some((x) => x.techId === 'purple'), '허식 자: 천천히 벌어지면 속도·창 미달로 발동 안 함');
}

/* ---- ⑤ 고죠 무량공처: 엄지·중지 교차 + 검지·약지·소지 접힘 + 0.45초 유지 ---- */
{
  const e = new GestureEngine('gojo');
  let ev = frames(e, [TWIST], nextT(9)); // 405ms < 450ms
  ok(!ev.some((x) => x.techId === 'void'), '무량공처: 0.45초 전에는 발동 안 함');
  ev = frames(e, [TWIST], nextT(2)); // 누적 495ms
  ok(ev.some((x) => x.techId === 'void') && !ev.some((x) => x.techId === 'purple'), '무량공처: 0.45초 유지 → 발동 (허식 자 오발 없음)');
  ev = frames(e, [TWIST], nextT(3));
  ok(!ev.some((x) => x.techId === 'void'), '무량공처: 유지 중 중복 발동 없음');
  frames(e, [], nextT(2));
  ev = frames(e, [TWIST], nextT(11));
  ok(ev.some((x) => x.techId === 'void'), '무량공처: 풀었다가 다시 유지하면 재발동');
  // 검지를 편 상태(핀치 계열)로는 무량공처 금지
  const e2 = new GestureEngine('gojo');
  const twistWithIndex = { ...TWIST, fingers: { index: true, middle: false, ring: false, pinky: false } };
  ev = frames(e2, [twistWithIndex], nextT(12));
  ok(!ev.some((x) => x.techId === 'void'), '무량공처: 검지·약지·소지가 접혀 있지 않으면 발동 안 함');
}

/* ---- ⑥ 스쿠나 해: 검지 1개 + 빠르고 곧은 직선 긋기만 (느린 이동·흔들림 금지) ---- */
{
  const strokeHand = (x, y) => ({ fingers: { index: true, middle: false, ring: false, pinky: false }, thumbExt: false, override: { 8: [x, y], 7: [x, y + 0.02] } });
  const e = new GestureEngine('sukuna');
  let ev = frames(e, [strokeHand(0.5, 0.5)], nextT(4));
  ok(!ev.some((x) => x.techId === 'dismantle'), '해: 검지만 들고 가만히 있으면 발동 안 함');
  // 느린 직선 이동 (0.008/프레임 ≈ 0.24/s < 최소 속도)
  let slowEv = [];
  for (let i = 1; i <= 12; i++) slowEv.push(...frames(e, [strokeHand(0.5 + i * 0.008, 0.5)], nextT(1)));
  ok(!slowEv.some((x) => x.techId === 'dismantle'), '해: 느리게 움직이면 절대 발동 안 함');
  // 제자리 흔들림(좌우 번갈아) → 금지
  let shakeEv = [];
  for (let i = 0; i < 10; i++) shakeEv.push(...frames(e, [strokeHand(0.6 + (i % 2 ? 0.025 : 0), 0.5)], nextT(1)));
  ok(!shakeEv.some((x) => x.techId === 'dismantle'), '해: 제자리 흔들림으로는 절대 발동 안 함');
  // 깨끗한 빠른 가로 긋기 → angle 포함 발동
  const e1 = new GestureEngine('sukuna');
  frames(e1, [strokeHand(0.3, 0.5)], nextT(2));
  let ev1 = [];
  for (let i = 1; i <= 5; i++) ev1.push(...frames(e1, [strokeHand(0.3 + i * 0.03, 0.5)], nextT(1)));
  const d1 = ev1.filter((x) => x.techId === 'dismantle');
  ok(d1.length === 1, `해: 빠른 직선 긋기 → 정확히 1회 발동 (실제 ${d1.length})`);
  ok(d1.length >= 1 && Number.isFinite(d1[0].opts && d1[0].opts.angle), '해: angle 포함 발동');
  ok(d1.length >= 1 && Math.abs(Math.sin(d1[0].opts.angle)) < 0.35, `해: 가로 긋기 → 가로 참격 각도 (angle=${d1.length ? d1[0].opts.angle.toFixed(2) : 'n/a'})`);
  // 이어서 반대로 다시 긋기 → 즉시 연속 발동
  let ev2 = [];
  for (let i = 1; i <= 5; i++) ev2.push(...frames(e1, [strokeHand(0.45 - i * 0.03, 0.5)], nextT(1)));
  ok(ev2.some((x) => x.techId === 'dismantle'), '해: 끊지 않고 반대로 다시 그어도 연속 발동');
  // 세로 긋기 각도
  const e2 = new GestureEngine('sukuna');
  frames(e2, [strokeHand(0.5, 0.62)], nextT(2));
  let ev3 = [];
  for (let i = 1; i <= 5; i++) ev3.push(...frames(e2, [strokeHand(0.5, 0.62 - i * 0.03)], nextT(1)));
  const d3 = ev3.find((x) => x.techId === 'dismantle');
  ok(d3 && Math.abs(Math.abs(Math.sin(d3.opts.angle)) - 1) < 0.35, `해: 세로 긋기 → 세로 참격 각도 (angle=${d3 ? d3.opts.angle.toFixed(2) : 'n/a'})`);
}

/* ---- ⑦ 스쿠나 팔: 한 손 5손가락 확실히 폄 + 상대를 향해 뻗음 ---- */
{
  const e = new GestureEngine('sukuna');
  let ev = frames(e, [OPEN], nextT(1));
  ok(ev.some((x) => x.techId === 'cleave') && ev.filter((x) => x.techId === 'cleave').length === 1, '팔: 손바닥을 펴 가리키기 → 발동');
  ev = frames(e, [OPEN], nextT(3));
  ok(!ev.some((x) => x.techId === 'cleave'), '팔: 유지 중 중복 발동 없음');
  frames(e, [], nextT(2));
  ev = frames(e, [OPEN], nextT(1));
  ok(ev.some((x) => x.techId === 'cleave'), '팔: 손을 내렸다 다시 가리키면 재발동');
}

/* ---- ⑧ 스쿠나 개: 3손가락 2단계 차지 확정 → 손이 확실히 펴지는 순간만 ---- */
{
  const e = new GestureEngine('sukuna');
  // 차지 없이 그냥 손 펴기 → 개 발동 절대 금지
  let ev0 = frames(e, [OPEN], nextT(2));
  ok(!ev0.some((x) => x.techId === 'fuga'), '개: 차지 확정 없이 손을 펴면 절대 발동 안 함');
  frames(e, [], nextT(2));
  // 3손가락 유지 → 2단계
  let ev = frames(e, [THREE_H], nextT(2));
  ok(e.chargeLevel === 1, `개: 3손가락 → 조준/차지 1단계 (chargeLevel=${e.chargeLevel})`);
  ev = frames(e, [THREE_H], nextT(5));
  ok(e.chargeLevel === 2, `개: 차지 완료 2단계 (chargeLevel=${e.chargeLevel})`);
  ok(e.label.includes('당김: 개'), `개: 프리뷰 상태 문구 "당김: 개 (손 펴면 발사)" (실제: ${e.label})`);
  ok(!ev.some((x) => x.techId === 'fuga'), '개: 차지 중에는 발사 안 됨');
  ev = frames(e, [OPEN], nextT(1));
  ok(ev.some((x) => x.techId === 'fuga'), '개: 차지 확정 후 손이 펴지는 순간 발사');
  ok(!ev.some((x) => x.techId === 'cleave'), '개: 발사 순간 팔(cleave) 오발 없음');
  ev = frames(e, [OPEN], nextT(3));
  ok(!ev.some((x) => x.techId === 'cleave') && !ev.some((x) => x.techId === 'fuga'), '개: 발사 직후 열린 손은 팔·개로 재발동되지 않음(잠금)');
  // 재무장
  frames(e, [], nextT(2));
  frames(e, [THREE_H], nextT(6));
  ev = frames(e, [OPEN], nextT(1));
  ok(ev.some((x) => x.techId === 'fuga'), '개: 재무장 후 다시 발사');
  // 양손 활시위: 두 손 거리가 벌어지면 즉시 2단계
  const e2 = new GestureEngine('sukuna');
  frames(e2, [{ ...THREE_H, cx: 0.45, handedness: 'Left' }, { ...THREE_H, cx: 0.55, handedness: 'Right' }], nextT(1));
  frames(e2, [{ ...THREE_H, cx: 0.36, handedness: 'Left' }, { ...THREE_H, cx: 0.64, handedness: 'Right' }], nextT(1));
  ok(e2.chargeLevel === 2, '개: 양손 당기기(거리 벌어짐) → 즉시 2단계');
  // 차지 도중 자세를 풀면(주먹) 발사 안 됨
  const e3 = new GestureEngine('sukuna');
  frames(e3, [THREE_H], nextT(6));
  ev = frames(e3, [FIST], nextT(10)); // 유예(0.35초) 경과 → 상태 해제
  ok(!ev.some((x) => x.techId === 'fuga'), '개: 차지 후 주먹으로 닫으면 발사되지 않고 해제');
  ev = frames(e3, [OPEN], nextT(1));
  ok(!ev.some((x) => x.techId === 'fuga'), '개: 해제 후 손을 펴도 발사 안 됨');
}

/* ---- ⑨ 스쿠나 복마어주자: 양손 손목 밀착 + 중지·약지만 + 0.4초 유지 ---- */
{
  const e = new GestureEngine('sukuna');
  let ev = frames(e, TWO_MR, nextT(8)); // 360ms < 400ms
  ok(!ev.some((x) => x.techId === 'shrine'), '복마어주자: 0.4초 전에는 발동 안 함');
  ev = frames(e, TWO_MR, nextT(2)); // 450ms
  ok(ev.some((x) => x.techId === 'shrine'), '복마어주자: 중지·약지만 편 양손 합장 0.4초 유지 → 발동');
  ev = frames(e, TWO_MR, nextT(3));
  ok(!ev.some((x) => x.techId === 'shrine'), '복마어주자: 유지 중 중복 발동 없음');
  frames(e, [], nextT(2));
  ev = frames(e, TWO_MR, nextT(10));
  ok(ev.some((x) => x.techId === 'shrine'), '복마어주자: 풀었다가 다시 하면 재발동');
  // 한 손만으로는 금지
  const e2 = new GestureEngine('sukuna');
  ev = frames(e2, [MR], nextT(12));
  ok(!ev.some((x) => x.techId === 'shrine'), '복마어주자: 한 손만으로는 발동 안 함');
  // 양손이 멀면 금지
  const e3 = new GestureEngine('sukuna');
  ev = frames(e3, [{ ...MR, cx: 0.25, handedness: 'Left' }, { ...MR, cx: 0.75, handedness: 'Right' }], nextT(12));
  ok(!ev.some((x) => x.techId === 'shrine'), '복마어주자: 손목이 떨어져 있으면 발동 안 함');
}

/* ---- 수인 9종 상호 배타: 각 수인 샘플이 다른 수인으로 오분류되지 않음 ---- */
section('3-b. 수인 9종 상호 배타 (샘플별 발동 기술 집합 = 정확히 1종)');
{
  const strokeHand = (x, y) => ({ fingers: { index: true, middle: false, ring: false, pinky: false }, thumbExt: false, override: { 8: [x, y], 7: [x, y + 0.02] } });
  const cases = [];
  { // 고죠 무하한
    const e = new GestureEngine('gojo'); const ev = frames(e, TWO_OPEN, nextT(10));
    cases.push(['고죠 무하한', ids(ev), 'infinity']);
  }
  { // 고죠 창
    const e = new GestureEngine('gojo'); let ev = frames(e, [OPEN], nextT(2)); ev = ev.concat(frames(e, [FIST], nextT(1)));
    cases.push(['고죠 창', ids(ev), 'blue']);
  }
  { // 고죠 혁
    const e = new GestureEngine('gojo'); frames(e, [POINT], nextT(6));
    const ev = frames(e, [{ ...POINT, scale: 1.25 }], nextT(1));
    cases.push(['고죠 혁', ids(ev), 'red']);
  }
  { // 고죠 허식 자
    const e = new GestureEngine('gojo'); frames(e, [PINCH], nextT(3));
    const ev = frames(e, [THREE_H], nextT(1));
    cases.push(['고죠 허식 자', ids(ev), 'purple']);
  }
  { // 고죠 무량공처
    const e = new GestureEngine('gojo'); const ev = frames(e, [TWIST], nextT(11));
    cases.push(['고죠 무량공처', ids(ev), 'void']);
  }
  { // 스쿠나 해
    const e = new GestureEngine('sukuna'); frames(e, [strokeHand(0.3, 0.5)], nextT(2));
    let ev = []; for (let i = 1; i <= 5; i++) ev.push(...frames(e, [strokeHand(0.3 + i * 0.03, 0.5)], nextT(1)));
    cases.push(['스쿠나 해', ids(ev), 'dismantle']);
  }
  { // 스쿠나 팔
    const e = new GestureEngine('sukuna'); const ev = frames(e, [OPEN], nextT(3));
    cases.push(['스쿠나 팔', ids(ev), 'cleave']);
  }
  { // 스쿠나 개
    const e = new GestureEngine('sukuna'); let ev = frames(e, [THREE_H], nextT(6)); ev = ev.concat(frames(e, [OPEN], nextT(1)));
    cases.push(['스쿠나 개', ids(ev), 'fuga']);
  }
  { // 스쿠나 복마어주자
    const e = new GestureEngine('sukuna'); const ev = frames(e, TWO_MR, nextT(10));
    cases.push(['스쿠나 복마어주자', ids(ev), 'shrine']);
  }
  for (const [name, got, want] of cases) {
    ok(got.length === 1 && got[0] === want, `${name}: 발동 집합 [${got.join(',')}] === [${want}]`);
  }
  // 9종 모두 한 번씩은 발동했다
  ok(new Set(cases.map((c) => c[2])).size === 9, '상호 배타 샘플이 9개 수인을 모두 커버');
}

/* ---- 수인 데이터 ↔ 캐릭터 기술 매핑 + v3 원작 고증 데이터 필드 ---- */
section('3-c. 수인 데이터 ↔ 캐릭터 기술 매핑 · 원작 고증 필드');
{
  const expect = {
    gojo: { infinity: 'both_open_front', blue: 'open_to_fist', red: 'point_thrust', purple: 'flick', void: 'twist' },
    sukuna: { dismantle: 'stroke', cleave: 'palm_point', fuga: 'bow_draw', shrine: 'pray_middle_ring' }
  };
  let count = 0;
  for (const c of CHARACTERS) {
    for (const t of c.techniques) {
      count++;
      ok(t.gestureId === expect[c.id][t.id], `${c.id}.${t.id} gestureId = ${expect[c.id][t.id]}`);
      ok(GESTURE_LIBRARY[t.gestureId] && GESTURE_LIBRARY[t.gestureId].short, `GESTURE_LIBRARY 에 ${t.gestureId} 등록`);
      ok(!!getTechnique(c.id, t.id), `getTechnique(${c.id}, ${t.id})`);
      ok(typeof t.castBanner === 'string' && t.castBanner.length > 0, `${c.id}.${t.id} castBanner(짧은 한글 플래시 대사) 존재`);
    }
  }
  ok(count === 9, `기술 9개 (실제 ${count})`);
  ok(Object.keys(GESTURE_LIBRARY).length === 9, 'GESTURE_LIBRARY 수인 9종');

  // 고죠 원작 고증 필드
  const g = (id) => getTechnique('gojo', id);
  ok(['infinity', 'blue', 'red', 'purple', 'void'].every((id) => g(id).sixEyesFlash === true), '고죠 5기술 모두 sixEyesFlash(육안 플래시)');
  ok(g('blue').vortex === true && g('blue').castBanner.includes('술식순전'), '창: vortex + "술식순전 · 蒼"');
  ok(g('red').whiteHotCore === true && g('red').castBanner.includes('술식반전'), '혁: whiteHotCore + "술식반전 · 赫"');
  ok(g('purple').dualityFusion === true && g('purple').castBanner.includes('허식'), '허식 자: dualityFusion + "허식 · 茈"');
  ok(g('void').galaxyDome === true && g('void').castBanner.includes('영역전개'), '무량공처: galaxyDome + "영역전개 · 無量空處"');
  ok(g('infinity').castBanner.includes('무하한'), '무하한: castBanner');
  // 스쿠나 원작 고증 필드
  const k = (id) => getTechnique('sukuna', id);
  ok(Array.isArray(k('dismantle').slashPalette) && k('dismantle').slashPalette.length === 3, '해: 백·흑·적 slashPalette 3색');
  ok(k('dismantle').castBanner.includes('해'), '해: castBanner "해 · 解"');
  ok(k('cleave').webSlash === true, '팔: webSlash(격자형 다중 참격)');
  ok(k('fuga').furnaceFlame === true && k('fuga').castBanner.includes('푸가'), '개: furnaceFlame(검은 화로 불꽃) + castBanner');
  ok(k('shrine').shrineRite === true && k('shrine').castBanner.includes('영역전개'), '복마어주자: shrineRite + castBanner');
  // 1인칭 손·팔 원작 디테일 (characters.js arm)
  const gojo = CHARACTERS.find((c) => c.id === 'gojo');
  const sukuna = CHARACTERS.find((c) => c.id === 'sukuna');
  ok(gojo.arm.sleeve === 0x0d1424 && gojo.arm.cuff === 0x4cc9ff, '고죠: 검은 교복 소매 + 푸른 육안 테마 컬러');
  ok(sukuna.arm.nail === 0x1b1b1b && sukuna.arm.tattoo !== undefined, '스쿠나: 검은 손톱 + 주술 문신 색');
  // 육안 테마 컬러(흰 눈/푸른 육안) — 고죠 color/color2
  ok(gojo.color === 0x4cc9ff && gojo.color2 === 0xc9f1ff, '고죠 테마 컬러(푸른 육안)');
}

/* ================================================================== */
/* 4. 기술 간 글로벌 딜레이 0.5초 (500ms)                                */
/* ================================================================== */
section('4. 기술 간 글로벌 0.5초 딜레이 (내부 타이머 · UI 표시 없음)');
{
  ok(GLOBAL_TECH_DELAY === 0.5, `GLOBAL_TECH_DELAY === 0.5 (실제 ${GLOBAL_TECH_DELAY})`);
  const gate = new CastGate();
  ok(gate.delayMs === 500, 'CastGate 내부 딜레이 500ms');
  ok(gate.tryCast(1000) === true, '딜레이: 첫 발동 허용 (t=0.0s)');
  ok(gate.tryCast(1100) === false, '딜레이: 0.1초 뒤 재호출 차단');
  ok(gate.tryCast(1490) === false, '딜레이: 0.49초 뒤 차단');
  ok(gate.tryCast(1550) === true, '딜레이: 0.55초 뒤 허용');
  ok(gate.tryCast(1600) === false, '딜레이: 허용 직후 0.05초 차단');
  ok(gate.tryCast(2050) === true, '딜레이: 정확히 0.5초 뒤 허용');
  ok(gate.remaining(2100) === 450, `남은 딜레이 계산 (실제 ${gate.remaining(2100)})`);

  // TechniqueSystem.cast 가 같은 게이트를 실제로 통과시키는지 (차단 시 false 반환)
  const scene = new THREE.Scene();
  const ts = new TechniqueSystem({
    scene, camera: new THREE.PerspectiveCamera(70, 1, 0.1, 100),
    player: {}, world: {}, destruction: {}, audio: {},
    rendererEngine: { quality: { fxLights: 2 } }, hooks: {}
  });
  ts.castGate.tryCast(5000);
  ok(ts.cast('infinity', { now: 5100 }) === false, 'TechniqueSystem.cast: 0.1초 뒤 재호출 차단 → false');
  ok(ts.cast('blue', { now: 5400 }) === false, 'TechniqueSystem.cast: 0.4초 뒤 차단 → false');

  // 소스 구조 검사
  const techSrc = readFileSync(join(ROOT, 'js/engine/techniques.js'), 'utf8');
  ok(/export const GLOBAL_TECH_DELAY = 0\.5/.test(techSrc), 'techniques.js: GLOBAL_TECH_DELAY = 0.5');
  ok(/class CastGate/.test(techSrc) && /this\.castGate\.tryCast\(now\)/.test(techSrc), 'techniques.js: cast() → CastGate.tryCast');
  ok(/this\.castGate\.reset\(\)/.test(techSrc), 'techniques.js: reset() → CastGate 초기화');
  ok(/MAX_RANGE = 1200/.test(techSrc) && /raycastAim\(/.test(techSrc), 'techniques.js: 무제한 사거리 레이캐스트 유지');
  ok(/_castFlair\(|_sixEyesPulse\(/.test(techSrc) && /tech\.slashPalette/.test(techSrc) && /tech\.furnaceFlame/.test(techSrc), 'techniques.js: 데이터 필드 기반 원작 고증 연출(_castFlair)');
  const techNoComments = techSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(!/cooldownBar|cooldown-bar|cooldownText|cooldown\s*UI/.test(techNoComments), 'techniques.js: 쿨타임 UI 없음');

  const mainSrc = readFileSync(join(ROOT, 'js/main.js'), 'utf8');
  ok(/tech\.castBanner/.test(mainSrc) && /triggerSixEyesFlash/.test(mainSrc) && /tech\.sixEyesFlash/.test(mainSrc), 'main.js: castBanner 자막 + sixEyesFlash 육안 플래시');
  ok(!/cooldown|쿨타임/.test(mainSrc.replace(/\/\*[\s\S]*?\*\//g, '')), 'main.js: 쿨타임/딜레이 표시 UI 없음');
}

/* ================================================================== */
/* 5. 보스 N마리 소환 (1 / 3 / 5 / 10)                                    */
/* ================================================================== */
section('5. 보스(주령) N마리 소환 — 원형 대형 간격 (1/3/5/10)');
{
  ok(BOSS_MAX_COUNT >= 30 && BOSS_MAX_COUNT <= 40, `최대 동시 소환 수 30~40 (실제 ${BOSS_MAX_COUNT})`);
  for (const n of [1, 3, 5, 10]) {
    const offs = formationOffsets(n, 8);
    ok(offs.length === n, `formationOffsets(${n}) → 정확히 ${n}개`);
    let minD = Infinity;
    for (let i = 0; i < offs.length; i++) {
      for (let j = i + 1; j < offs.length; j++) {
        minD = Math.min(minD, Math.hypot(offs[i].fx - offs[j].fx, offs[i].fz - offs[j].fz));
      }
    }
    if (n === 1) ok(minD === Infinity, 'formationOffsets(1) → 중심 1점');
    else ok(minD >= 8 * 0.8, `formationOffsets(${n}): 최소 간격 ${minD.toFixed(2)}m ≥ spacing×0.8`);
  }
  ok(formationOffsets(1, 8)[0].fx === 0 && formationOffsets(1, 8)[0].fz === 0, '1마리는 바라보는 지점 중심에 소환');

  // 실제 BossManager.spawn(..., count) 동작 (스텁 월드/파괴/오디오/플레이어 + 실제 Three.js Scene)
  const scene = new THREE.Scene();
  const world = { hasGround: () => true, isFreeSpot: () => true };
  const destruction = { spawnRing() {}, spawnFlash() {}, spawnDust() {}, spawnGlow() {} };
  const audio = { portal() {}, hit() {} };
  const player = { pos: { x: 0, y: 0, z: 0 }, addShake() {}, applyImpulse() {} };
  const mgr = new BossManager({ scene, world, destruction, audio, player, techniquesRef: { current: null } });
  const origin = { x: 0, y: 1.6, z: 0 };
  const dir = { x: 0, y: -0.12, z: -1 };
  const baseChildren = scene.children.length;
  for (const n of [1, 3, 5, 10]) {
    mgr.removeAll();
    const res = mgr.spawn('cursed', origin, dir, n);
    ok(mgr.bosses.length === n, `spawn(cursed, count=${n}) → ${n}마리 생성 (실제 ${mgr.bosses.length})`);
    ok(n === 1 ? (res && res.id) : (Array.isArray(res) && res.length === n), `spawn(count=${n}) 반환값 형태`);
    let minD = Infinity;
    for (let i = 0; i < mgr.bosses.length; i++) {
      for (let j = i + 1; j < mgr.bosses.length; j++) {
        const a = mgr.bosses[i].group.position, b = mgr.bosses[j].group.position;
        minD = Math.min(minD, Math.hypot(a.x - b.x, a.z - b.z));
      }
    }
    if (n > 1) ok(minD >= 2.6 * 2, `spawn(count=${n}): 보스 몸통이 겹치지 않게 간격 ${minD.toFixed(1)}m ≥ 5.2m`);
    // 모두 바라보는 지점(0,-13.4)을 중심으로 반경 30m 이내의 원형 대형에 배치
    ok(mgr.bosses.every((b) => Math.hypot(b.group.position.x, b.group.position.z + 13.4) <= 30), `spawn(count=${n}): 바라보는 지점 기준 원형 대형`);
  }
  mgr.removeAll();
  ok(mgr.bosses.length === 0, '전체 제거 → 0마리');
  ok(scene.children.length === baseChildren, `전체 제거 시 씬에서 모두 제거 (children ${scene.children.length} === ${baseChildren})`);

  // 최대 동시 수 제한 (30 + 10 → 36 유지)
  mgr.spawn('cursed', origin, dir, 30);
  mgr.spawn('cursed', origin, dir, 10);
  ok(mgr.bosses.length === BOSS_MAX_COUNT, `최대 동시 ${BOSS_MAX_COUNT}마리 제한 유지 (실제 ${mgr.bosses.length})`);
  mgr.removeAll();

  // 소스/UI 구조
  const mainSrc = readFileSync(join(ROOT, 'js/main.js'), 'utf8');
  const htmlSrc = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const cssSrc = readFileSync(join(ROOT, 'styles.css'), 'utf8');
  ok(/data-boss-count="1"[\s\S]*data-boss-count="3"[\s\S]*data-boss-count="5"[\s\S]*data-boss-count="10"/.test(htmlSrc), 'index.html: 마릿수 버튼 1·3·5·10 템플릿');
  ok(/boss-count-tpl/.test(htmlSrc) && /boss-count-tpl/.test(mainSrc), 'index.html ↔ main.js: boss-count-tpl 연결');
  ok(/case 'boss-count'/.test(mainSrc) && /bosses\.spawn\(typeId, origin, dir, count\)/.test(mainSrc), 'main.js: 소환 시 선택 마릿수 전달');
  ok(/\.boss-count-seg/.test(cssSrc), 'styles.css: 마릿수 선택 버튼 스타일');
  const bossSrc = readFileSync(join(ROOT, 'js/engine/boss.js'), 'utf8');
  ok(/spawn\(typeId, origin, dir, count = 1\)/.test(bossSrc) && /formationOffsets\(want, spacing\)/.test(bossSrc), 'boss.js: spawn(..., count) 원형 대형 구현');
}

/* ================================================================== */
/* 6. 실사풍 개선 항목 구조 검사                                          */
/* ================================================================== */
section('6. 실사풍 그래픽 · 원작 고증 · 캐시/문서 구조 검사');
{
  // ---- 렌더러: 시네마틱 조명 프리셋 (황혼/밤/주간, 기본 황혼=시부야 블루아워) ----
  ok(!!LIGHTING_PRESETS.dusk && !!LIGHTING_PRESETS.night && !!LIGHTING_PRESETS.day, 'renderer.js: LIGHTING_PRESETS 황혼/밤/주간 3종');
  ok(/블루아워|황혼/.test(LIGHTING_PRESETS.dusk.label), `황혼 프리셋 라벨 (${LIGHTING_PRESETS.dusk.label})`);
  ok(LIGHTING_PRESETS.noon !== undefined || LIGHTING_PRESETS.dusk.windowGlow > LIGHTING_PRESETS.day.windowGlow, '황혼: 창문 실내광이 주간보다 강함');
  ok(LIGHTING_PRESETS.dusk.wetness > LIGHTING_PRESETS.day.wetness && LIGHTING_PRESETS.night.lampGlow > LIGHTING_PRESETS.day.lampGlow, '황혼·밤: 젖은 노면·가로등 글로우 강조');
  ok(DEFAULT_SETTINGS.lighting === 'dusk', 'DEFAULT_SETTINGS.lighting 기본값 = dusk(황혼)');
  const rdSrc = readFileSync(join(ROOT, 'js/engine/renderer.js'), 'utf8');
  ok(/setLighting\(name\)/.test(rdSrc) && /onLightingChange/.test(rdSrc), 'renderer.js: setLighting + onLightingChange');
  ok(/FogExp2/.test(rdSrc) && /PMREMGenerator/.test(rdSrc) && /UnrealBloomPass/.test(rdSrc), 'renderer.js: FogExp2·PMREM·Bloom 유지');
  const mainSrc = readFileSync(join(ROOT, 'js/main.js'), 'utf8');
  ok(/data-action="lighting"/.test(mainSrc) && /renderer\.setLighting\(settings\.lighting/.test(mainSrc), 'main.js: 설정 메뉴 조명 프리셋 세그먼트 + 적용');

  // ---- 월드: 건축 디테일 · 가로수 잎 클러스터 · 도로 디테일 ----
  const wSrc = readFileSync(join(ROOT, 'js/engine/world.js'), 'utf8');
  ok(/createLeafClusterCanvas/.test(wSrc) && /alphaTest: 0\.42/.test(wSrc) && /leafCluster/.test(wSrc), 'world.js: 알파 잎 클러스터 텍스처(소프트 나뭇잎 카드)');
  ok(/new THREE\.TubeGeometry/.test(wSrc) && /Card|cardsPerTree|branchesPerTree/.test(wSrc), 'world.js: 휘어진 Tube 줄기 + 다층 가지 + 잎 클러스터 카드');
  ok(/_buildArchDetails\(/.test(wSrc) && /mullion/.test(wSrc) && /spandrel/.test(wSrc), 'world.js: 커튼월 멀리언·층별 스팬드럴 밴드');
  ok(/balconySlab/.test(wSrc) && /balconies|crowns/.test(wSrc) && /_buildRooftops/.test(wSrc), 'world.js: 발코니/테라스·세트백 크라운·옥상 디테일');
  ok(/canopies/.test(wSrc) && /awnings/.test(wSrc) && /neon/.test(wSrc) && /neonMats/.test(wSrc), 'world.js: 1층 캐노피·어닝·네온 간판');
  ok(/_buildPuddles\(/.test(wSrc) && /puddle/.test(wSrc) && /envMapIntensity: 1\.8/.test(wSrc), 'world.js: 젖은 아스팔트 웅덩이 반사');
  ok(/_buildStreetFurniture\(/.test(wSrc) && /trafficLamp|trafficPole/.test(wSrc) && /guardrail/.test(wSrc) && /busStop/.test(wSrc), 'world.js: 신호등·가드레일·버스정류장');
  ok(/lampHaloMat/.test(wSrc) && /createGlowSpriteCanvas/.test(wSrc), 'world.js: 가로등 헤일로 스프라이트');
  ok(/applyLighting\(preset\)/.test(wSrc) && /windowGlow/.test(wSrc) && /wetness/.test(wSrc), 'world.js: applyLighting(창문 실내광·네온·젖은 노면)');
  ok(/createFacadePBR/.test(wSrc) && /bumpMap/.test(wSrc) && /roughnessMap/.test(wSrc) && /emissiveMap/.test(wSrc), 'world.js: PBR 텍스처 유지');

  // ---- 파괴 파편: 불규칙 다면체 + 얇은 유리판 + 스파크/연기 ----
  const dSrc = readFileSync(join(ROOT, 'js/engine/destruction.js'), 'utf8');
  ok(/DodecahedronGeometry/.test(dSrc) && /TetrahedronGeometry/.test(dSrc) && /jitterGeometry/.test(dSrc), 'destruction.js: 불규칙 다면체(Dodecahedron/Tetrahedron 변형) 파편');
  ok(/glassShard|glass: mkPool/.test(dSrc) && /BoxGeometry\(1, 1, 0\.07\)/.test(dSrc) && /opacity: 0\.62/.test(dSrc), 'destruction.js: 얇은 유리판 파편 풀(glass)');
  ok(/debrisPools/.test(dSrc) && /spawnGlow\([\s\S]{0,200}0xffb14a/.test(dSrc), 'destruction.js: 3종 파편 풀 + 스파크 혼합');
  ok(!/const geo = new THREE\.BoxGeometry\(1, 1, 1\);\s*const mat = new THREE\.MeshStandardMaterial\(\{ color: 0xffffff, roughness: 0\.9/.test(dSrc), 'destruction.js: 밋밋한 단일 큐브 파편 제거');
  ok(/makeSoftSpriteCanvas/.test(dSrc) && /uMap/.test(dSrc), 'destruction.js: 소프트 스프라이트 연기/글로우 유지');

  // ---- 보스 모델: 유기적 곡면 (BoxGeometry 없음) ----
  const bSrc = readFileSync(join(ROOT, 'js/engine/boss.js'), 'utf8');
  const modelSrc = bSrc.slice(0, bSrc.indexOf('const BUILDERS = {'));
  ok(!/new THREE\.BoxGeometry/.test(modelSrc), 'boss.js 모델 빌더: BoxGeometry 완전 제거');
  ok(/latheBody\(/.test(modelSrc) && /LatheGeometry/.test(modelSrc) && /Lathe/.test(modelSrc), 'boss.js: Lathe 회전체 유기적 몸통');
  ok(/tubeAlong\(/.test(modelSrc) && /TubeGeometry/.test(modelSrc), 'boss.js: 곡선 Tube 촉수·팔');
  ok(/TorusGeometry/.test(modelSrc) && /ConeGeometry/.test(modelSrc) && /CapsuleGeometry/.test(modelSrc) && /SphereGeometry/.test(modelSrc), 'boss.js: Torus/Cone/Capsule/Sphere 유기 조합');
  ok(/arcHorn\(|갈비뼈|rib/.test(modelSrc) && /eyeGlow/.test(modelSrc), 'boss.js: 뿔·갈비뼈·발광 눈');

  // ---- 캐시 / 문서 / 버전 ----
  const swSrc = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  ok(/CACHE_VERSION = 'ja-v3\.0\.0'/.test(swSrc) && /ja-runtime-v3\.0\.0/.test(swSrc), 'sw.js: CACHE_VERSION = ja-v3.0.0');
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  ok(pkg.version === '3.0.0', 'package.json version 3.0.0');
  ok(/test-v3\.mjs/.test(pkg.scripts.test), 'package.json test → test-v3.mjs');
  const readme = readFileSync(join(ROOT, 'README_KO.md'), 'utf8');
  ok(/v3\.0\.0/.test(readme) && /0\.5초/.test(readme) && /황혼/.test(readme) && /오발/.test(readme), 'README_KO.md: v3 변경 내역·딜레이·조명·오발 방지 설명');
  ok(/육안|六眼/.test(readme) && /문신/.test(readme) && /castBanner/.test(readme), 'README_KO.md: 고죠 육안·스쿠나 문신·원작 고증 데이터 필드 설명');

  const htmlSrc = readFileSync(join(ROOT, 'index.html'), 'utf8');
  ok(/id="six-eyes-flash"/.test(htmlSrc), 'index.html: 육안 플래시 오버레이');
  ok(/type="importmap"/.test(htmlSrc) && /three\/addons\//.test(htmlSrc), 'index.html: import map 유지');
  const htmlNoMeta = htmlSrc.replace(/<meta[^>]*>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  ok(!/체력바|경험치|레벨|점수|퀘스트|승패/.test(htmlNoMeta), 'index.html: 금지 HUD 요소 없음');
  const cssSrc = readFileSync(join(ROOT, 'styles.css'), 'utf8');
  ok(/#cam-label\s*\{[^}]*position:\s*absolute[^}]*bottom:\s*0/.test(cssSrc), 'styles.css: 프리뷰 안쪽 하단 상태 표시(cam-label)');
  ok(/#six-eyes-flash/.test(cssSrc) && /#six-eyes-flash\.show/.test(cssSrc), 'styles.css: 육안 플래시 애니메이션');
  const handSrc = readFileSync(join(ROOT, 'js/engine/handTracking.js'), 'utf8');
  ok(/fingerState/.test(handSrc) && /properIntersect/.test(handSrc), 'handTracking.js: 손가락 상태 벡터 + 교차 판정');
  ok(/infinityHold|pointReadyHold|pinchSnapWindow|voidHold|strokeStraight|shrineHold/.test(handSrc), 'handTracking.js: v3 타이밍 상수 테이블');
  ok(/PREVIEW|statusText|_previewStatus/.test(handSrc), 'handTracking.js: 프리뷰 1줄 상태 표시');
}

console.log(`\n결과: ${fail === 0 ? '✅ 통과' : '❌ 실패'} (검사 ${pass + fail}건, 실패 ${fail}건)`);
process.exit(fail === 0 ? 0 : 1);
