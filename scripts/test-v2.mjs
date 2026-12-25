#!/usr/bin/env node
/*
 * JUJUTSU: AWAKENING v2.0.0 — 단위 검사 (npm test)
 * ------------------------------------------------------------------
 *  1) 레이캐스트 수학: rayAABB / raySphere / 첫 충돌 선택 (사거리 무제한 판정)
 *  2) 주령 소멸 판정: 충분한 피격 누적 · 치명타/영역전개/허식 자/개 직격 → 완전 소멸(재조립 없음)
 *  3) 수인 9종 상태머신: 새 손동작이 모두 정확히 발동하고, 손을 풀거나 전환하면 즉시 재발동(잠금 없음)
 *  4) 데이터/구조 검사: 고정 사거리 제거, 쿨타임/잠금 제거, 보스 완전 제거, 캐시 버전 v2, 후처리 폴백 등
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { rayAABB, raySphere, pickNearest } from '../js/engine/raycast.js';
import { createBossCombatState, applyBossHit, BOSS_MAX_HP } from '../js/engine/combat.js';
import { classifyHand, GestureEngine, GESTURE_TUNING } from '../js/engine/handTracking.js';
import { CHARACTERS, GESTURE_LIBRARY, getTechnique } from '../js/config/characters.js';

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
  // 원점 (0,2,0), +z 방향. z=50에 박스 (x -5..5, y 0..10, z 50..56)
  const t = rayAABB(0, 2, 0, 0, 0, 1, -5, 0, 50, 5, 10, 56);
  ok(near(t, 50), `rayAABB 정면 충돌 t=50 (실제 ${t})`);
  // 엇나간 광선 → 미스
  ok(rayAABB(20, 2, 0, 0, 0, 1, -5, 0, 50, 5, 10, 56) === -1, 'rayAABB 미스 → -1');
  // 하늘로 쏘는 광선(dy>0) → 어떤 박스도 안 맞음
  ok(rayAABB(0, 2, 0, 0, 0.4, 0.9, -5, 0, 50, 5, 10, 56) === -1, 'rayAABB 하늘 방향 → 미스');
  // 시작점이 박스 내부 → 0
  ok(rayAABB(0, 5, 52, 0, 0, 1, -5, 0, 50, 5, 10, 56) === 0, 'rayAABB 내부 시작 → 0');
  // 구 충돌: (0,2,0) → (0,0,1), 중심 (0,2,100) r=3 → t=97
  const ts = raySphere(0, 2, 0, 0, 0, 1, 0, 2, 100, 3);
  ok(near(ts, 97), `raySphere t=97 (실제 ${ts})`);
  ok(raySphere(0, 2, 0, 0, 0, 1, 50, 2, 100, 3) === -1, 'raySphere 미스 → -1');
  // 여러 후보 중 가장 먼저 부딪히는 것 = 1,200m 한계까지만
  const best = pickNearest([{ t: 800, id: 'far' }, { t: 42, id: 'near' }, { t: 2000, id: 'beyond' }].map((c) => ({ ...c })), 1200);
  ok(best && best.id === 'near', 'pickNearest: 가장 가까운 충돌 지점 선택');
  const none = pickNearest([{ t: 1300 }], 1200);
  ok(none === null, 'pickNearest: 1,200m 밖(하늘)은 정리 대상 → null');
}

/* ================================================================== */
/* 2. 주령 소멸 판정 — 한 번 죽으면 완전 제거                              */
/* ================================================================== */
section('2. 주령 소멸 판정 (내부 수치 · 표시 없음)');
{
  const s = createBossCombatState();
  ok(s.maxHp === BOSS_MAX_HP, '초기 내부 수치 생성');
  // 약한 참격 1회 — 아직 생존
  const r1 = applyBossHit(s, { kind: 'cut', force: 14 });
  ok(!r1.dead && s.hp > 0 && s.hp < BOSS_MAX_HP, `해 1회: 생존 (hp ${s.hp.toFixed(1)})`);
  let dead = false, steps = 0;
  while (!dead && steps < 20) { dead = applyBossHit(s, { kind: 'cut', force: 14 }).dead; steps++; }
  ok(dead && s.hp === 0 && steps <= 4, `해 누적 ${steps + 1}회 → 완전 소멸`);
  // 치명타 계열 즉사
  for (const [kind, force] of [['void', 0], ['shrine', 16], ['purple', 22], ['fireball', 30], ['blast', 34]]) {
    const st = createBossCombatState();
    const r = applyBossHit(st, { kind, force });
    ok(r.dead && r.lethal, `${kind}(force ${force}) → 즉시 완전 소멸 판정`);
  }
  // 일반 폭발(창 force 18)은 즉사 아님, 누적
  const s2 = createBossCombatState();
  ok(!applyBossHit(s2, { kind: 'implode', force: 18 }).dead, '창(implode) 1회는 생존');
  ok(applyBossHit(s2, { kind: 'implode', force: 18 }).dead === false && applyBossHit(s2, { kind: 'implode', force: 18 }).dead === true, '창 3회 누적 → 소멸');
  // 소멸한 뒤에는 추가 피격이 없음 (Boss.applyHit 는 alive/dying 가드)
  const bossSrc = readFileSync(join(ROOT, 'js/engine/boss.js'), 'utf8');
  ok(/if \(!this\.alive \|\| this\.dying\) return;/.test(bossSrc), 'Boss.applyHit: 소멸(dying) 후 재타격 무시');
  ok(/die\(dir, info = \{\}\)/.test(bossSrc) && /removeBoss\(this, true\)/.test(bossSrc), 'Boss.die() → 씬에서 완전 제거(removeBoss)');
  ok(!/startShatter|_restoreParts|shard reassembl/.test(bossSrc) && !/this\.shatterT/.test(bossSrc), 'v1 재조립(분쇄 후 복원) 로직 제거됨');
  const bossNoComments = bossSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(!/hpBar|healthBar|damageNumber|점수|승패\s*화면/.test(bossNoComments), '체력바·데미지 숫자·점수·승패 UI 없음');
}

/* ================================================================== */
/* 3. 수인 9종 상태머신 — 손 랜드마크 합성으로 실제 검증                    */
/* ================================================================== */
section('3. 수인 9종 상태머신 (v2 손동작)');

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
const nextT = (n = 1, dt = 45) => Array.from({ length: n }, () => (clock += dt));

/* ---- 고죠 ① 무하한: 양손 다 쫙 펴서 카메라에 비추기 ---- */
{
  const e = new GestureEngine('gojo');
  let ts = nextT(2);
  let ev = frames(e, [{ cx: 0.42, handedness: 'Left' }, { cx: 0.58, handedness: 'Right' }], ts);
  ok(ev.some((x) => x.techId === 'infinity') && ev.filter((x) => x.techId === 'infinity').length === 1, '무하한: 양손 활짝 → 1회 발동');
  ev = frames(e, [{ cx: 0.42, handedness: 'Left' }, { cx: 0.58, handedness: 'Right' }], nextT(3));
  ok(!ev.some((x) => x.techId === 'infinity'), '무하한: 계속 유지 중에는 재발동 안 함(유지)');
  // 손을 풀면 즉시 재무장 → 다시 활짝 펴면 바로 재발동
  ev = frames(e, [], nextT(1));
  ev = frames(e, [{ cx: 0.42, handedness: 'Left' }, { cx: 0.58, handedness: 'Right' }], nextT(1));
  ok(ev.some((x) => x.techId === 'infinity'), '무하한: 손을 풀고 다시 펴면 즉시 재발동(잠금 없음)');
}

/* ---- 고죠 ② 창: 손바닥 폈다가 주먹으로 접기 ---- */
{
  const e = new GestureEngine('gojo');
  let fired = null;
  let ts = nextT(2);
  fired = frames(e, [{ fingers: { index: true, middle: true, ring: true, pinky: true } }], ts);
  ok(!fired.some((x) => x.techId === 'blue'), '창: 손바닥만 펴진 상태에서는 발동 안 함');
  ts = nextT(1);
  fired = frames(e, [{ fingers: { index: false, middle: false, ring: false, pinky: false }, thumbExt: false }], ts);
  ok(fired.some((x) => x.techId === 'blue'), '창: 펴기→주먹 전환 순간 발동');
  // 다시 펴고 다시 접으면 즉시 또 발동 (연속)
  ts = nextT(2);
  frames(e, [{ fingers: { index: true, middle: true, ring: true, pinky: true } }], ts);
  ts = nextT(1);
  fired = frames(e, [{ fingers: { index: false, middle: false, ring: false, pinky: false }, thumbExt: false }], ts);
  ok(fired.some((x) => x.techId === 'blue'), '창: 재전환 시 즉시 재발동(무한 연사)');
}

/* ---- 고죠 ③ 혁: 검지 일자 유지 → 삿대질(찌르기) ---- */
{
  const e = new GestureEngine('gojo');
  const pointHand = { fingers: { index: true, middle: false, ring: false, pinky: false }, thumbExt: false };
  let ts = nextT(2);
  let ev = frames(e, [pointHand], ts);
  ok(!ev.some((x) => x.techId === 'red'), '혁: 검지만 세운 상태에서는 아직 발동 안 함');
  ts = nextT(4); // 130ms 이상 유지
  ev = frames(e, [pointHand], ts);
  ok(!ev.some((x) => x.techId === 'red'), '혁: 유지하는 동안(찌르기 전) 발동 안 함');
  // 손이 카메라 쪽으로 커짐(찌르기) → 즉시 발동
  ts = nextT(1);
  ev = frames(e, [{ ...pointHand, scale: 1.22 }], ts);
  ok(ev.some((x) => x.techId === 'red'), '혁: 검지 유지 후 찌르기(thrust) 순간 발동');
  // 손을 풀고 다시 검지 → 유지 → 찌르기 → 재발동
  frames(e, [], nextT(3));
  frames(e, [pointHand], nextT(5));
  ev = frames(e, [{ ...pointHand, scale: 1.22 }], nextT(1));
  ok(ev.some((x) => x.techId === 'red'), '혁: 재무장 후 다시 발동');
}

/* ---- 고죠 ④ 허식 자: 딱밥 (엄지-중지 접촉 → 빠른 튕김) ---- */
{
  const e = new GestureEngine('gojo');
  const pinchHand = {
    fingers: { index: true, middle: false, ring: false, pinky: false }, thumbExt: false,
    override: { 2: [0.45, 0.77], 3: [0.44, 0.75], 4: [0.455, 0.735], 10: [0.5, 0.62], 11: [0.49, 0.66], 12: [0.462, 0.734] }
  };
  const snapHand = {
    fingers: { index: true, middle: true, ring: false, pinky: false }, thumbExt: true
  };
  let ev = frames(e, [pinchHand], nextT(2));
  ok(!ev.some((x) => x.techId === 'purple') && !ev.some((x) => x.techId === 'void'), '허식 자: 엄지-중지 붙인 상태에서는 아직 발동 안 함(꼬임 아님)');
  ev = frames(e, [snapHand], nextT(1));
  ok(ev.some((x) => x.techId === 'purple'), '허식 자: 붙였다가 딱밤 튕김 → 발동');
  // 다시 붙이고 튕기면 즉시 재발동
  frames(e, [pinchHand], nextT(2));
  ev = frames(e, [snapHand], nextT(1));
  ok(ev.some((x) => x.techId === 'purple'), '허식 자: 재전환 시 즉시 재발동');
}

/* ---- 고죠 ⑤ 무량공처: 엄지와 중지 꼬기 ---- */
{
  const e = new GestureEngine('gojo');
  const twistHand = {
    fingers: { index: false, middle: false, ring: false, pinky: false }, thumbExt: false,
    override: { 2: [0.53, 0.76], 3: [0.49, 0.74], 4: [0.45, 0.72], 10: [0.5, 0.62], 11: [0.49, 0.68], 12: [0.48, 0.74] }
  };
  let ev = frames(e, [twistHand], nextT(2));
  ok(ev.some((x) => x.techId === 'void') && !ev.some((x) => x.techId === 'purple'), '무량공처: 엄지·중지 꼬기 → 발동 (딱밥 오발 없음)');
  ev = frames(e, [twistHand], nextT(2));
  ok(!ev.some((x) => x.techId === 'void'), '무량공처: 유지 중 중복 발동 없음');
  frames(e, [], nextT(1));
  ev = frames(e, [twistHand], nextT(1));
  ok(ev.some((x) => x.techId === 'void'), '무량공처: 풀었다가 다시 꼬면 즉시 재발동');
}

/* ---- 스쿠나 ⑥ 해: 검지로 허공 긋기 → 각도 전달 + 연속 긋기 ---- */
{
  const e = new GestureEngine('sukuna');
  const point = { fingers: { index: false, middle: false, ring: false, pinky: false }, thumbExt: false };
  // index 만 펴기
  const strokeHand = (x, y) => ({
    fingers: { index: true, middle: false, ring: false, pinky: false }, thumbExt: false,
    override: { 8: [x, y], 7: [x, y + 0.02] }
  });
  frames(e, [strokeHand(0.5, 0.5)], nextT(2));
  // 오른쪽(raw +x)으로 긋기
  let ev = [];
  for (let i = 1; i <= 4; i++) ev.push(...frames(e, [strokeHand(0.5 + i * 0.03, 0.5)], nextT(1)));
  const d1 = ev.filter((x) => x.techId === 'dismantle');
  ok(d1.length >= 1 && Number.isFinite(d1[0].opts && d1[0].opts.angle), '해: 검지로 허공 긋기 → angle 포함 발동');
  ok(d1.length >= 1 && Math.abs(Math.sin(d1[0].opts.angle)) < 0.35, `해: 가로 긋기 → 가로 참격 각도 (angle=${d1.length ? d1[0].opts.angle.toFixed(2) : 'n/a'})`);
  // 이어서 반대 방향으로 다시 긋기 → 즉시 추가 발동(연속 긋기)
  let ev2 = [];
  for (let i = 1; i <= 4; i++) ev2.push(...frames(e, [strokeHand(0.62 - i * 0.03, 0.5)], nextT(1)));
  ok(ev2.some((x) => x.techId === 'dismantle'), '해: 끊지 않고 반대로 다시 그어도 즉시 연속 발동');
  // 세로 긋기 각도 검증
  const e2 = new GestureEngine('sukuna');
  frames(e2, [strokeHand(0.5, 0.62)], nextT(2));
  let ev3 = [];
  for (let i = 1; i <= 4; i++) ev3.push(...frames(e2, [strokeHand(0.5, 0.62 - i * 0.03)], nextT(1)));
  const d3 = ev3.find((x) => x.techId === 'dismantle');
  ok(d3 && Math.abs(Math.abs(Math.sin(d3.opts.angle)) - 1) < 0.35, `해: 세로 긋기 → 세로 참격 각도 (angle=${d3 ? d3.opts.angle.toFixed(2) : 'n/a'})`);
}

/* ---- 스쿠나 ⑦ 팔: 손바닥을 펴서 손가락 쪽으로 가리키기 ---- */
{
  const e = new GestureEngine('sukuna');
  const open = { fingers: { index: true, middle: true, ring: true, pinky: true }, thumbExt: true };
  let ev = frames(e, [open], nextT(2));
  ok(ev.some((x) => x.techId === 'cleave') && ev.filter((x) => x.techId === 'cleave').length === 1, '팔: 손바닥을 펴 손가락으로 가리키기 → 발동');
  ev = frames(e, [open], nextT(3));
  ok(!ev.some((x) => x.techId === 'cleave'), '팔: 유지 중 중복 발동 없음');
  frames(e, [], nextT(1));
  ev = frames(e, [open], nextT(1));
  ok(ev.some((x) => x.techId === 'cleave'), '팔: 손을 풀고 다시 가리키면 즉시 재발동');
}

/* ---- 스쿠나 ⑧ 개: 세 손가락(엄지·검지·중지) → 활시위 → 손 펴면 발사 ---- */
{
  const e = new GestureEngine('sukuna');
  const three = { fingers: { index: true, middle: true, ring: false, pinky: false }, thumbExt: true };
  const open = { fingers: { index: true, middle: true, ring: true, pinky: true }, thumbExt: true };
  let ev = frames(e, [three], nextT(2));
  ok(e.chargeLevel === 1, `개: 세 손가락 → 조준/차지 1단계 (chargeLevel=${e.chargeLevel})`);
  ev = frames(e, [three], nextT(5)); // 220ms 경과
  ok(e.chargeLevel === 2, `개: 활시위 당김 완료 2단계 (chargeLevel=${e.chargeLevel})`);
  ok(!ev.some((x) => x.techId === 'fuga'), '개: 당기는 동안에는 발사 안 됨');
  ev = frames(e, [open], nextT(1));
  ok(ev.some((x) => x.techId === 'fuga'), '개: 화살 잡은 손이 펴지는 순간 발사!');
  ok(!ev.some((x) => x.techId === 'cleave'), '개: 발사 순간 팔(cleave) 오발 없음');
  ev = frames(e, [open], nextT(2));
  ok(!ev.some((x) => x.techId === 'cleave'), '개: 발사 직후 열린 손이 팔로 오발되지 않음(잠금)');
  // 손을 닫았다가 다시 세 손가락 → 당김 → 손 펴기 → 재발동
  frames(e, [], nextT(1));
  frames(e, [three], nextT(6));
  ev = frames(e, [open], nextT(1));
  ok(ev.some((x) => x.techId === 'fuga'), '개: 재무장 후 다시 발사');
  // 양손 활시위: 두 손 거리가 벌어지면 더 빨리 2단계
  const e2 = new GestureEngine('sukuna');
  frames(e2, [{ ...three, cx: 0.45, handedness: 'Left' }, { ...three, cx: 0.55, handedness: 'Right' }], nextT(1));
  frames(e2, [{ ...three, cx: 0.36, handedness: 'Left' }, { ...three, cx: 0.64, handedness: 'Right' }], nextT(1));
  ok(e2.chargeLevel === 2, '개: 양손 당기기(거리 벌어짐) → 즉시 2단계');
}

/* ---- 스쿠나 ⑨ 복마어주자: 양손 맞대되 검지·새끼 접고 중지·약지만 ---- */
{
  const e = new GestureEngine('sukuna');
  const mr = { fingers: { index: false, middle: true, ring: true, pinky: false }, thumbExt: false };
  let ev = frames(e, [{ ...mr, cx: 0.47, handedness: 'Left' }, { ...mr, cx: 0.53, handedness: 'Right' }], nextT(2));
  ok(ev.some((x) => x.techId === 'shrine'), '복마어주자: 중지·약지만 편 양손 합장 → 발동');
  ev = frames(e, [{ ...mr, cx: 0.47, handedness: 'Left' }, { ...mr, cx: 0.53, handedness: 'Right' }], nextT(2));
  ok(!ev.some((x) => x.techId === 'shrine'), '복마어주자: 유지 중 중복 발동 없음');
  frames(e, [], nextT(1));
  ev = frames(e, [{ ...mr, cx: 0.47, handedness: 'Left' }, { ...mr, cx: 0.53, handedness: 'Right' }], nextT(1));
  ok(ev.some((x) => x.techId === 'shrine'), '복마어주자: 풀었다가 다시 하면 즉시 재발동');
}

/* ---- 수인 데이터 정합성 ---- */
section('3-b. 수인 데이터 ↔ 캐릭터 기술 매핑');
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
      const tech = getTechnique(c.id, t.id);
      ok(!!tech, `getTechnique(${c.id}, ${t.id})`);
    }
  }
  ok(count === 9, `기술 9개 (실제 ${count})`);
  ok(Object.keys(GESTURE_LIBRARY).length === 9, 'GESTURE_LIBRARY 수인 9종');
}

/* ================================================================== */
/* 4. 소스 구조 검사                                                    */
/* ================================================================== */
section('4. 소스 구조 검사 (사거리 무제한 · 연속 발사 · 보스 · 그래픽 · 캐시)');
{
  const charsSrc = readFileSync(join(ROOT, 'js/config/characters.js'), 'utf8');
  ok(!/maxDist\s*:/.test(charsSrc), 'characters.js: 고정 maxDist 제거');
  ok(!/params:\s*\{[^}]*\b(range|distance)\s*:/.test(charsSrc), 'characters.js: 고정 range/distance 파라미터 제거');
  ok(!/range\s*:/.test(charsSrc), 'characters.js: destruction.range 제거');

  const techSrc = readFileSync(join(ROOT, 'js/engine/techniques.js'), 'utf8');
  ok(/MAX_RANGE = 1200/.test(techSrc), 'techniques.js: 초원거리 정리 한계 1,200m');
  ok(/raycastAim\(/.test(techSrc) && /this\.world\.raycast/.test(techSrc), 'techniques.js: 월드+보스 레이캐스트 사거리 판정');
  ok(!/P\.maxDist|P\.distance|P\.range\b/.test(techSrc), 'techniques.js: 기술별 고정 사거리 참조 없음');
  ok(/cast\(techId, opts = \{\}\)/.test(techSrc) && !/cooldown|_cool|lastCastT/.test(techSrc), 'techniques.js: cast(techId, opts) · 쿨타임/잠금 없음');
  ok(/_flashLight\(/.test(techSrc) && /fxLights/.test(techSrc), 'techniques.js: 동적 PointLight 조명 반응');
  ok(/_spawnTravelSlash\(/.test(techSrc) && /opts\.angle/.test(techSrc), 'techniques.js: 해(解) 긋는 방향(angle) 회전 참격');
  ok(/setFugaCharge/.test(techSrc), 'techniques.js: 개(開) 조준 오라/차지 연출');

  const handSrc = readFileSync(join(ROOT, 'js/engine/handTracking.js'), 'utf8');
  ok(!/firedKey|otherCount|sameCount/.test(handSrc), 'handTracking.js: v1 디바운스 잠금(firedKey) 제거');
  ok(/class GestureEngine/.test(handSrc), 'handTracking.js: v2 GestureEngine 상태머신');
  ok(/onGesture\(tech\.id, ev\.opts \|\| null\)/.test(handSrc), 'handTracking.js: 옵션(angle) 포함 발동 콜백');

  const worldSrc = readFileSync(join(ROOT, 'js/engine/world.js'), 'utf8');
  ok(/raycast\(origin, dir, maxDist = 1200\)/.test(worldSrc), 'world.js: raycast(origin, dir, maxDist)');
  ok(/bumpMap/.test(worldSrc) && /roughnessMap/.test(worldSrc) && /emissiveMap/.test(worldSrc), 'world.js: PBR(범프·러프니스·발광) 텍스처');
  ok(/_buildStorefronts|_buildRooftops|_buildRoadDetails/.test(worldSrc), 'world.js: 1층 상가·옥상·도로 디테일 빌더');
  ok(/createFacadePBR|createAsphaltPBR|createPavementPBR|createStorefrontAtlas/.test(worldSrc), 'world.js: PBR 절차 텍스처 생성기');

  const rdSrc = readFileSync(join(ROOT, 'js/engine/renderer.js'), 'utf8');
  ok(/FogExp2/.test(rdSrc), 'renderer.js: FogExp2 안개');
  ok(/PMREMGenerator/.test(rdSrc) && /scene\.environment/.test(rdSrc), 'renderer.js: PMREM 환경맵');
  ok(/three\/addons\/postprocessing\/EffectComposer\.js/.test(rdSrc) && /UnrealBloomPass/.test(rdSrc) && /OutputPass/.test(rdSrc), 'renderer.js: EffectComposer + UnrealBloomPass + OutputPass');
  ok(/_initPostFx[\s\S]*catch/.test(rdSrc), 'renderer.js: 후처리 로드 실패 시 자동 폴백');
  ok(/bloom: false/.test(rdSrc), 'renderer.js: Low 화질 블룸 OFF');

  const destSrc = readFileSync(join(ROOT, 'js/engine/destruction.js'), 'utf8');
  ok(/makeSoftSpriteCanvas/.test(destSrc) && /uMap/.test(destSrc), 'destruction.js: 소프트 스프라이트(원형 그라데이션) 파티클');

  const audioSrc = readFileSync(join(ROOT, 'js/engine/audio.js'), 'utf8');
  ok(/_sub\(/.test(audioSrc) && /_crack\(/.test(audioSrc) && /_debris\(/.test(audioSrc) && /_drone\(/.test(audioSrc), 'audio.js: 서브킥·크랙·파편·공명 드론 다층 레이어');
  ok(/bossDeath\(\)/.test(audioSrc), 'audio.js: 주령 소멸음');

  const mainSrc = readFileSync(join(ROOT, 'js/main.js'), 'utf8');
  ok(/slashOptsFor\(t\.id\)/.test(mainSrc) && /SLASH_ANGLES/.test(mainSrc), 'main.js: 수인 패드·키보드 → 해(解) 각도 연동');
  ok(/onCharge/.test(mainSrc) && /setFugaCharge/.test(mainSrc), 'main.js: 개(開) 차지 콜백 연결');

  const swSrc = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  ok(/CACHE_VERSION = 'ja-v2\.0\.0'/.test(swSrc), 'sw.js: CACHE_VERSION = ja-v2.0.0');
  ok(/raycast\.js/.test(swSrc) && /combat\.js/.test(swSrc), 'sw.js: 신규 모듈 APP_SHELL 등록');

  const htmlSrc = readFileSync(join(ROOT, 'index.html'), 'utf8');
  ok(/type="importmap"/.test(htmlSrc) && /three\/addons\//.test(htmlSrc), 'index.html: import map (후처리 CDN 모듈용)');
  ok(!/체력바|경험치|레벨|점수|퀘스트|승패/.test(htmlSrc.replace(/<meta[^>]*>/g, '')), 'index.html: 금지 HUD 요소 없음');
}

console.log(`\n결과: ${fail === 0 ? '✅ 통과' : '❌ 실패'} (검사 ${pass + fail}건, 실패 ${fail}건)`);
process.exit(fail === 0 ? 0 : 1);
