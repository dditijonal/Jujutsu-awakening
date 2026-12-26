/*
 * JUJUTSU: AWAKENING — 손 인식 (iPad 전면 카메라 + MediaPipe HandLandmarker) · v4.0.0
 * ==============================================================================
 * v4.0.0 — 실제 사용자 손동작 영상(IMG_3671~3675) 기준 스쿠나 5대 수인 통합 + 고죠 v3 안정 판정 유지
 *
 *  · 손가락 상태 벡터: 엄지·검지·중지·약지·소지의 straight/curl/bendPip/bendDip/tipDistance 를 계산해
 *    "확실히 폄(extended)" · "확실히 접힘(curled)" 만 인정합니다.
 *
 *  [고죠 사토루 — v3 안정 판정 유지]
 *    ① 무하한  = 양손 모두 5손가락 확실히 폄 + 손바닥 정면 + 비겹침 + 0.35초 유지
 *    ② 창      = 한 손 5손가락 확실히 폄(유지) → 5손가락 확실히 접힌 주먹 전환 순간 1회
 *    ③ 혁      = 검지 1개만 확실히 폄 유지 → READY → 급찌르기(크기 급증 또는 방향 급회전)
 *    ④ 허식 자 = 엄지 끝·중지 끝 핀치 유지 → 0.25초 안 큰 거리·속도로 딱밤 스냅
 *    ⑤ 무량공처 = 엄지·중지 교차/밀착 + 검지·약지·소지 접힘 + 0.45초 유지
 *
 *  [료멘 스쿠나 — 5대 영상 수인]
 *    ① 해(解)      = 검지 1개만 확실히 폄 + 0.14초 유지 또는 옆·대각선 휘두름 (연속 참격과 분리)
 *                     → angle 은 참격의 시각적 기울기(roll) 전용! 발사 궤적은 항상 화면 정중앙.
 *    ② 팔(捌)      = 주먹/접힘 → 4~5손가락 활짝 펼침 전환(0.45초 내) 또는 전진 버스트 (0.38초 쿨다운)
 *    ③ 공간참(空)  = 검지+중지 2지 자세에서 대기 없이 즉시 스와이프 (방향 무관 — 발사 궤적은 정중앙)
 *    ④ 개(開·푸가) = 관대한 양손 활당기기 — 두 손이 보이고 A-프레임(복마어주자)이 아니면,
 *                     한 손이 정지/느슨한 주먹(fist/other/point 혼합 허용)이고 두 손 거리가 0.08 이상
 *                     증가하거나 뒷손이 뒤로 당겨지며 펼쳐질 때 즉시 발동!
 *                     (미러 프리뷰 문구: 2손 감지 시 `개 준비 — 당겨서 발사!`)
 *    ⑤ 복마어주자(領) = A-프레임 삼각형 텐트 — wristDist 0.10~0.78, topTipDist <= 0.18,
 *                     wristDist >= topTipDist×1.35, 0.35초 유지
 *
 *  · 카메라 프리뷰 하단 1줄 상태 표시. 쿨타임·잠금 UI 없음.
 *  · classifyHand · GestureEngine 은 DOM/MediaPipe 의존이 없어 Node 단위 검사가 가능합니다.
 */
import { getTechnique, GESTURE_LIBRARY } from '../config/characters.js';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const VISION_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17]
];

/* ------------------------- 기하 헬퍼 (aspect 보정) ------------------------- */
export function dist(a, b, aspect = 1) {
  const dx = (a.x - b.x) * aspect;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function norm2(x, y) {
  const l = Math.hypot(x, y);
  return l > 1e-9 ? { x: x / l, y: y / l } : { x: 0, y: 0 };
}

/** 세 점 a-b-c 의 b 에서의 굽힘 각(rad, 0 = 일직선(폄), π = 완전히 접혀 되돌아옴) */
export function bendAngle(a, b, c, aspect = 1) {
  const ax = (a.x - b.x) * aspect, ay = a.y - b.y;
  const cx = (c.x - b.x) * aspect, cy = c.y - b.y;
  const la = Math.hypot(ax, ay) || 1e-9, lc = Math.hypot(cx, cy) || 1e-9;
  const cos = clamp((ax * cx + ay * cy) / (la * lc), -1, 1);
  return Math.PI - Math.acos(cos);
}

/** 두 선분 AB, CD가 서로 '관통' 교차하는가 (끝점 접촉 제외 — 딱밥과 꼬임 구분용) */
function properIntersect(a, b, c, d, aspect = 1) {
  const ax = a.x * aspect, ay = a.y, bx = b.x * aspect, by = b.y;
  const cx = c.x * aspect, cy = c.y, dx = d.x * aspect, dy = d.y;
  const ccw = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const A = { x: ax, y: ay }, B = { x: bx, y: by }, C = { x: cx, y: cy }, D = { x: dx, y: dy };
  const d1 = ccw(C, D, A), d2 = ccw(C, D, B), d3 = ccw(A, B, C), d4 = ccw(A, B, D);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

const FINGER_IDS = {
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20]
};

/* --------------------------- 허용 임계값 (v4) --------------------------- */
export const POSE_THRESHOLDS = {
  straightExtended: 0.82,      // MCP→TIP 직선도 (1 = 완전 일직선)
  bendPipExtended: 1.00,       // PIP 굽힘 각 상한
  bendDipExtended: 0.95,       // DIP 굽힘 각 상한
  tipAdvance: 0.55,            // 손끝이 MCP 보다 손 크기의 이만큼 더 멀어야 폄
  straightCurled: 0.62,        // 이 아래면 접힘
  bendPipCurled: 1.45,
  bendDipCurled: 1.25,
  curledAdvance: 0.45,
  thumbStraightExtended: 0.74,
  thumbReachExtended: 0.72,
  thumbReachCurled: 0.55,
  palmFacingOpen: 0.30,        // 손바닥 정면도 완화 (4손가락↑ 펴짐이면 손바닥 자세)
  twoFingerTipGap: 0.55,       // 검지·중지 끝 간격 / 손 크기 (나란히)
  prayerTipGap: 0.62,          // 중지·약지 끝 간격 / 손 크기 (나란히)
  edgeMargin: 0.03,            // 손목/손끝이 프레임 경계 밖이면 '화면 이탈'
  edgeMarginTip: 0.06
};

/**
 * 손 하나(21 랜드마크) 분류.
 * MediaPipe 랜드마크 21개, aspect = 카메라 프레임 종횡비(width/height, 보통 1.333).
 * 반환: cls('open'|'fist'|'point'|'three'|'mr'|'two'|'prayer'|'other') · fingerState · 각 방향/좌표.
 */
export function classifyHand(lm, aspect = 1.333) {
  const P = POSE_THRESHOLDS;
  const wrist = lm[0];
  const palm = dist(wrist, lm[9], aspect) || 1e-4;           // 손목 → 중지 MCP = 손 크기 기준
  const palmWidth = dist(lm[5], lm[17], aspect);              // 검지 MCP → 소지 MCP
  const palmFacing = palmWidth / palm;                        // 클수록 손바닥이 카메라 정면

  const fingerState = {};
  const ext = [];
  const cur = [];
  for (const key of ['index', 'middle', 'ring', 'pinky']) {
    const [mI, pI, dI, tI] = FINGER_IDS[key];
    const mcp = lm[mI], pip = lm[pI], dip = lm[dI], tip = lm[tI];
    const s1 = dist(mcp, pip, aspect), s2 = dist(pip, dip, aspect), s3 = dist(dip, tip, aspect);
    const chain = s1 + s2 + s3 || 1e-9;
    const straight = dist(mcp, tip, aspect) / chain;          // 1.0 = 완전히 폄
    const bendPip = bendAngle(mcp, pip, dip, aspect);
    const bendDip = bendAngle(pip, dip, tip, aspect);
    const tipFromWrist = dist(tip, wrist, aspect) / palm;
    const pipFromWrist = dist(pip, wrist, aspect) / palm;
    const mcpFromWrist = dist(mcp, wrist, aspect) / palm;
    const curl = clamp((1 - straight) * 1.15, 0, 1.5);
    const extended = straight > P.straightExtended
      && bendPip < P.bendPipExtended
      && bendDip < P.bendDipExtended
      && tipFromWrist > mcpFromWrist + P.tipAdvance;
    const curled = straight < P.straightCurled
      || (bendPip > P.bendPipCurled && bendDip > P.bendDipCurled && tipFromWrist < mcpFromWrist + P.curledAdvance);
    fingerState[key] = {
      extended: extended && !curled,
      curled: curled && !extended,
      straight, curl, bendPip, bendDip, tipFromWrist, pipFromWrist, mcpFromWrist,
      tip, pip, mcp
    };
    ext.push(extended && !curled);
    cur.push(curled && !extended);
  }

  /* ---- 엄지 ---- */
  const t1 = lm[1], t2 = lm[2], t3 = lm[3], t4 = lm[4];
  const tChain = dist(t1, t2, aspect) + dist(t2, t3, aspect) + dist(t3, t4, aspect) || 1e-9;
  const thumbStraight = dist(t1, t4, aspect) / tChain;
  const thumbReach = dist(t4, lm[5], aspect) / palm; // 검지 밑 관절에서 엄지끝까지 (손 크기 대비)
  const thumbExtended = thumbStraight > P.thumbStraightExtended && thumbReach > P.thumbReachExtended;
  const thumbCurled = thumbReach < P.thumbReachCurled || thumbStraight < 0.50;
  fingerState.thumb = {
    extended: thumbExtended && !thumbCurled, curled: thumbCurled && !thumbExtended,
    straight: thumbStraight, reach: thumbReach, tip: t4
  };

  const f = fingerState;
  const [indexExt, middleExt, ringExt, pinkyExt] = ext;
  const [indexCur, middleCur, ringCur, pinkyCur] = cur;
  const nExt = ext.filter(Boolean).length;
  const nCur = cur.filter(Boolean).length;

  const indexTipToMiddleTip = dist(lm[8], lm[12], aspect) / palm;
  const middleTipToRingTip = dist(lm[12], lm[16], aspect) / palm;

  /* ---- 포즈 분류 (서로 배타) ---- */
  let cls = 'other';
  if (indexExt && middleExt && ringExt && pinkyExt && palmFacing >= P.palmFacingOpen) cls = 'open';
  else if (indexExt && middleExt && ringCur && pinkyCur && !f.thumb.extended && indexTipToMiddleTip < P.twoFingerTipGap) cls = 'two';
  else if (indexExt && middleCur && ringCur && pinkyCur) cls = 'point';
  else if (middleExt && ringExt && indexCur && pinkyCur && !f.thumb.extended && middleTipToRingTip < P.prayerTipGap) cls = 'prayer';
  else if (!indexExt && !middleExt && !ringExt && !pinkyExt && thumbCurled) cls = 'fist';
  else if (indexExt && middleExt && !ringExt && !pinkyExt && f.thumb.extended) cls = 'three';
  else if (!indexExt && middleExt && ringExt && !pinkyExt && thumbCurled) cls = 'mr';

  /* ---- 위치 / 방향 ---- */
  const palmCenter = {
    x: (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5,
    y: (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5
  };
  // 검지가 가리키는 방향 (손목 → 검지 끝, 화면 y 는 아래+)
  const idxLen = dist(lm[8], wrist, aspect) || 1e-4;
  const indexDir = { x: ((lm[8].x - wrist.x) * aspect) / idxLen, y: (lm[8].y - wrist.y) / idxLen };
  const midLen = dist(lm[12], wrist, aspect) || 1e-4;
  const fingerDir = { x: ((lm[12].x - wrist.x) * aspect) / midLen, y: (lm[12].y - wrist.y) / midLen };

  const inFrame = wrist.x >= -P.edgeMargin && wrist.x <= 1 + P.edgeMargin
    && wrist.y >= -P.edgeMargin && wrist.y <= 1 + P.edgeMargin
    && lm[12].x >= -P.edgeMarginTip && lm[12].x <= 1 + P.edgeMarginTip
    && lm[12].y >= -P.edgeMarginTip && lm[12].y <= 1 + P.edgeMarginTip
    && lm[8].x >= -P.edgeMarginTip && lm[8].x <= 1 + P.edgeMarginTip
    && lm[8].y >= -P.edgeMarginTip && lm[8].y <= 1 + P.edgeMarginTip;

  return {
    cls, ext, cur, nExt, nCur,
    closed: nCur >= 3,
    fist: nExt === 0 && nCur >= 3,
    thumbExt: f.thumb.extended, thumbCurled: f.thumb.curled,
    spread: dist(lm[8], lm[20], aspect) / palm,
    palm, palmWidth, palmFacing,
    fingerState,
    indexDir, fingerDir,
    wrist, indexTip: lm[8], middleTip: lm[12], ringTip: lm[16], pinkyTip: lm[20], thumbTip: lm[4],
    palmCenter,
    sx: 1 - palmCenter.x,          // 거울 화면 기준 x (0=왼쪽, 1=오른쪽)
    sy: palmCenter.y,              // 0=위, 1=아래
    tipNdc: { x: 1 - 2 * lm[8].x, y: 1 - 2 * lm[8].y },
    palmNdc: { x: 1 - 2 * palmCenter.x, y: 1 - 2 * palmCenter.y },
    inFrame,
    lm, aspect
  };
}

/* ================================================================== */
/*  GestureEngine (순수 로직 — Node 단위 검사 가능, DOM/MediaPipe 의존 없음)   */
/* ================================================================== */
export const GESTURE_TUNING = {
  /* 공통 */
  handLostReset: 220,        // 손이 사라진 뒤 상태 초기화(ms)

  /* ── 고죠 사토루 (v3 안정 판정 유지) ── */
  infinityHold: 350,         // 양손 활짝 + 손바닥 정면 유지 시간(ms)
  infinityMinPalmFacing: 0.72,
  infinityMinSep: 0.11,
  openHoldMin: 55,           // 창: 5손가락 확실히 편 상태 최소 유지(ms)
  openMinFrames: 2,
  openFistWindow: 800,       // 편 상태 → 주먹 전환 허용 시간(ms)
  pointReadyHold: 180,       // 혁: 검지 1개 유지 → READY(ms)
  redMotionWindow: 110,
  redGrowRatio: 1.14,
  redGrowRate: 2.4,
  redRotate: 0.5,
  redRotRate: 3.0,
  pinchTouch: 0.30,          // 허식 자: 엄지 끝·중지 끝 접촉
  pinchApart: 0.80,          // 튕겨 벌어진 거리 (palm 대비)
  pinchHoldFrames: 2,
  pinchSnapWindow: 250,
  pinchSnapVel: 5.0,
  twistDist: 0.50,           // 무량공처: 엄지·중지 교차/밀착
  twistBeyond: 0.12,
  voidHold: 450,

  /* ── 스쿠나 — 해(解): 검지 1개 유지(0.14s) 또는 옆·대각선 휘두름 ── */
  dismantleHold: 140,
  dismantleCooldown: 220,
  dismantleRearm: 650,       // 검지 자세를 계속 유지해도 자동 재장전
  dismantleSwingSpeed: 0.35, // 화면폭/초
  dismantleSwingMinMove: 0.045,
  dismantleSwingSpan: 120,

  /* ── 스쿠나 — 팔(捌): 주먹/접힘 → 4~5손가락 펼침(0.45s 내) / 전진 버스트 ── */
  cleaveBurstWindow: 450,
  cleaveHoldMin: 45,
  cleaveWindow: 230,
  cleaveMinRefAge: 60,
  cleaveGrow: 1.14,
  cleaveGrowRate: 1.30,
  cleaveCooldown: 380,

  /* ── 스쿠나 — 공간참(空): 2지 즉시 스와이프 ── */
  spaceSwipeWindow: 350,
  spaceSwipeDist: 0.12,
  spaceSwipeSpeed: 0.55,
  spaceSwipeMinMove: 0.05,
  spaceSwipeStraight: 0.35,
  spaceCooldown: 600,
  spaceMaxStateMs: 4000,

  /* ── 스쿠나 — 개(開·푸가): 관대한 양손 활당기기 ── */
  fugaMinRefAge: 100,
  fugaWindow: 850,
  fugaPullDist: 0.08,        // 두 손 거리 증가 임계값 (관대)
  fugaReleasePull: 0.05,
  fugaCooldown: 520,
  fugaHistMax: 950,

  /* ── 스쿠나 — 복마어주자(領): A-프레임 삼각형 텐트 ── */
  shrineHold: 350,
  shrineMaxReadyMs: 1500,
  aframeWristMin: 0.10,
  aframeWristMax: 0.78,
  aframeTipMax: 0.18,
  aframeTriangleRatio: 1.35,
  aframeCenterXMin: 0.20,
  aframeCenterXMax: 0.80,
  aframeCenterYMin: 0.15,
  aframeCenterYMax: 0.85,

  /* (v3 호환 별칭 — 문서/구조 검사용) */
  strokeMinDist: 0.11, strokeMinVel: 0.35, strokeStraight: 0.72, strokeIdleReset: 260,
  fugaAimTime: 220, fugaReleaseGrace: 350, shrineWristDist: 0.5
};

const STATUS_IDLE = '대기';
const TECH_LABEL = {
  infinity: '무하한', blue: '창', red: '혁', purple: '허식 자', void: '무량공처',
  dismantle: '해', cleave: '팔', space: '공간참', fuga: '개', shrine: '복마어주자'
};

/** 복마어주자 A-프레임 텐트에 쓸 수 있는 손 (합장/중지·약지 수인, 또는 중지·약지가 둘 다 펴진 손) */
export function isTentHand(h) {
  if (!h) return false;
  if (h.cls === 'prayer' || h.cls === 'mr') return true;
  if (h.cls === 'open' || h.cls === 'two' || h.cls === 'point' || h.closed) return false;
  const f = h.fingerState;
  return !!(f && f.middle && f.middle.extended && f.ring && f.ring.extended);
}

/** 개(開·푸가) 활대(anchor)로 인정할 손 — 주먹·느슨한 주먹(closed/other)·검지(point)까지 허용 */
export function isFugaAnchor(h) {
  if (!h) return false;
  if (h.cls === 'prayer' || h.cls === 'mr' || h.cls === 'open' || h.cls === 'two') return false;
  return !!(h.fist || h.closed || h.cls === 'other' || h.cls === 'point');
}

/** 4~5손가락 활짝 펼침 (엄지 자유) */
function isOpen4(h) {
  return !!h && h.cls === 'open';
}

export class GestureEngine {
  constructor(characterId = 'gojo') {
    this.characterId = characterId;
    this.reset();
  }

  setCharacter(id) {
    if (id === this.characterId) return;
    this.characterId = id;
    this.reset();
  }

  reset() {
    this.handStates = new Map();
    this.infHoldT = 0;
    this.infFired = false;
    this.shrineHoldT = 0;
    this.shrineFired = false;
    this.fugaHist = new Map();
    this.fugaCooldownUntil = 0;
    this.spaceCooldownUntil = 0;
    this.chargeLevel = 0;
    this.label = STATUS_IDLE;
    this.lastEvents = [];
    this.lastNow = 0;
  }

  _st(id) {
    let st = this.handStates.get(id);
    if (!st) {
      st = {
        missingSince: 0, lastSeen: 0,
        /* 고죠 */
        openFrames: 0, openT: 0, openFramesCount: 0,
        pointT: 0, redFired: false, redHist: [],
        pinchActive: false, pinchHold: 0, pinchLastT: 0, pinchDistPrev: 0, pinchArmed: false,
        twistT: 0, voidFired: false,
        stroke: null, cleaveHold: false,
        /* 스쿠나 v4 */
        pointStart: 0, pointFired: false, pointFiredAt: 0, pointHist: [], dismantleCdUntil: 0,
        openStart: 0, cleaveFired: false, cleaveCdUntil: 0, openHist: [], lastClosedAt: 0, openBurstConsumed: -1,
        swipeHist: []
      };
      this.handStates.set(id, st);
    }
    return st;
  }

  _resetPoseTransient(st) {
    st.openT = 0; st.openFramesCount = 0;
    st.pointT = 0; st.redFired = false; st.redHist = [];
    st.pinchActive = false; st.pinchHold = 0; st.pinchArmed = false; st.pinchLastT = 0;
    st.twistT = 0; st.voidFired = false;
    st.stroke = null;
    st.cleaveHold = false;
    /* 스쿠나 전이 상태 */
    st.pointStart = 0; st.pointFired = false; st.pointFiredAt = 0; st.pointHist = [];
    st.openStart = 0; st.cleaveFired = false; st.openHist = [];
    st.swipeHist = [];
  }

  _resetTransient(st) {
    st.openFrames = 0;
    st.lastClosedAt = 0;
    st.openBurstConsumed = -1;
    st.dismantleCdUntil = 0;
    st.cleaveCdUntil = 0;
    this._resetPoseTransient(st);
  }

  /** 엄지끝-중지끝 거리 / palm, 꼬임(교차·넘어섬) 판정 (고죠) */
  _thumbMiddle(h) {
    const lm = h.lm;
    const asp = h.aspect || 1.333;
    const palm = h.palm || 1e-4;
    const dTM = lm ? dist(lm[4], lm[12], asp) / palm : 1;
    let cross = false, beyond = 0;
    if (lm) {
      cross = properIntersect(lm[2], lm[4], lm[10], lm[12], asp);
      const mdx = (lm[12].x - lm[0].x) * asp, mdy = lm[12].y - lm[0].y;
      const mlen = Math.hypot(mdx, mdy) || 1e-4;
      beyond = (((lm[4].x - lm[12].x) * asp) * mdx + (lm[4].y - lm[12].y) * mdy) / mlen / palm;
    }
    return { dTM, cross, beyond };
  }

  /**
   * 카메라 1프레임 처리.
   * @param {Array} handsInfo classifyHand 결과 배열 (handedness 속성 포함)
   * @param {number} now ms
   * @returns {Array<{techId:string, opts?:object}>}
   */
  update(handsInfo, now = (typeof performance !== 'undefined' ? performance.now() : 0)) {
    const T = GESTURE_TUNING;
    const events = [];
    const list = (handsInfo || []).filter(Boolean);

    // 같은 handedness 라벨이 중복되면 뒤의 것을 구분 (겹침/오검출 오발 방지)
    const usedIds = new Set();
    const H = list.map((info, i) => {
      let id = info.handedness || ('h' + i);
      if (usedIds.has(id)) id = id + '#' + i;
      usedIds.add(id);
      return { info, id };
    });

    const seen = new Set();
    this.chargeLevel = 0;
    this.label = STATUS_IDLE;
    this.lastNow = now;

    if (this.characterId === 'gojo') {
      this._updateGojo({ H, events, now, T, seen });
    } else {
      this._updateSukuna({ H, events, now, T, seen });
    }

    /* 사라진 손 상태 정리 */
    for (const [id, st] of this.handStates) {
      if (seen.has(id)) continue;
      if (!st.missingSince) {
        st.missingSince = now;
        this._resetPoseTransient(st);
        st.lastClosedAt = 0; st.openBurstConsumed = -1;
      }
      if (now - st.missingSince > T.handLostReset) this._resetTransient(st);
      if (now - st.lastSeen > 6000) this.handStates.delete(id);
    }

    // 같은 프레임 중복 정리
    const dedup = [];
    const once = new Set();
    for (const ev of events) {
      const key = ev.techId === 'dismantle' ? 'dismantle:' + (ev.opts && Number.isFinite(ev.opts.angle) ? ev.opts.angle.toFixed(2) : '') : ev.techId;
      if (once.has(key)) continue;
      once.add(key);
      dedup.push(ev);
    }
    this.lastEvents = dedup;
    return dedup;
  }

  /* ================================================================ */
  /*  고죠 사토루 — 무하한 · 창 · 혁 · 허식 자 · 무량공처 (v3 유지)        */
  /* ================================================================ */
  _updateGojo({ H, events, now, T, seen }) {
    // 고죠의 'open' 은 v3 엄격 기준(엄지 포함 5손가락) 유지
    const isOpenS = (h) => h.cls === 'open' && h.thumbExt === true;
    const isFistS = (h) => h.cls === 'fist';
    const isPointS = (h) => h.cls === 'point';

    /* ① 무하한 (最高 우선순위) — 양손 모두 5손가락 확실히 폄 + 손바닥 정면 + 겹침 금지 + 0.35초 유지 */
    let infReady = false;
    if (H.length >= 2) {
      const a = H[0].info, b = H[1].info;
      const sep = dist(a.palmCenter, b.palmCenter, a.aspect || 1.333);
      infReady = isOpenS(a) && isOpenS(b)
        && a.palmFacing >= T.infinityMinPalmFacing && b.palmFacing >= T.infinityMinPalmFacing
        && sep >= T.infinityMinSep;
      if (H[0].id === H[1].id) infReady = false;
    }
    let infinityFired = false;
    if (infReady) {
      if (!this.infHoldT) { this.infHoldT = now; this.infFired = false; }
      const hold = now - this.infHoldT;
      if (!this.infFired && hold >= T.infinityHold) {
        events.push({ techId: 'infinity' });
        this.infFired = true;
        infinityFired = true;
      }
      if (!this.label || this.label === STATUS_IDLE) {
        this.label = this.infFired ? '무하한 전개 중 (양손 유지)' : `무하한 준비… ${Math.min(9.9, hold / 1000).toFixed(1)}s`;
      }
    } else {
      this.infHoldT = 0;
      this.infFired = false;
    }

    let statusPriority = this.label !== STATUS_IDLE ? 3 : 0;

    for (const { info: h, id } of H) {
      const st = this._st(id);
      seen.add(id); st.lastSeen = now; st.missingSince = 0;
      const f = h.fingerState || {};
      const { dTM, cross, beyond } = this._thumbMiddle(h);
      const pinchContact = dTM < T.pinchTouch && f.index && f.index.extended && f.thumb && f.thumb.curled
        && f.middle && f.middle.curled && f.ring && f.ring.curled && f.pinky && f.pinky.curled;

      /* ④ 무량공처 — 엄지·중지 교차/밀착 + 검지·약지·소지 확실히 접힘 + 0.45초 유지 */
      const twistPose = (f.index && f.index.curled) && (f.ring && f.ring.curled) && (f.pinky && f.pinky.curled)
        && (cross || (dTM < T.twistDist && beyond > T.twistBeyond));
      if (twistPose) {
        if (!st.twistT) { st.twistT = now; st.voidFired = false; }
        const hold = now - st.twistT;
        if (!st.voidFired && hold >= T.voidHold) {
          events.push({ techId: 'void' });
          st.voidFired = true;
        }
        if (statusPriority < 2) {
          statusPriority = 2;
          this.label = st.voidFired ? '무량공처 전개!' : `무량공처 집중… ${(hold / 1000).toFixed(1)}s`;
        }
      } else {
        st.twistT = 0; st.voidFired = false;
      }

      /* ② 창 — 한 손(양손 무하한 미충족) 5손가락 확실히 폄 유지 → 5손가락 확실히 접힌 주먹 전환 */
      if (isOpenS(h) && !infReady && !twistPose) {
        if (!st.openT) { st.openT = now; st.openFramesCount = 0; }
        st.openFramesCount++;
      } else if (st.openT && (now - st.openT) > T.openFistWindow) {
        st.openT = 0; st.openFramesCount = 0;
      }
      if (isFistS(h) && st.openT && !infReady
        && st.openFramesCount >= T.openMinFrames
        && (now - st.openT) >= T.openHoldMin
        && (now - st.openT) <= T.openFistWindow) {
        events.push({ techId: 'blue' });
        st.openT = 0; st.openFramesCount = 0;
      }
      if (isOpenS(h) && !infReady && statusPriority < 1) {
        statusPriority = 1;
        this.label = '창 준비: 5손가락 편 손 → 주먹으로 접으면 발사';
      }

      /* ③ 혁 — 검지 1개만 확실히 폄(핀치 접촉 시 제외) 유지 → READY → 급격한 찌르기만 발사 */
      if (isPointS(h) && !pinchContact) {
        if (!st.pointT) { st.pointT = now; st.redFired = false; st.redHist = []; }
        st.redHist.push({ t: now, palm: h.palm, dx: h.indexDir.x, dy: h.indexDir.y, z: h.indexTip.z });
        while (st.redHist.length && now - st.redHist[0].t > 260) st.redHist.shift();
        const readyHold = now - st.pointT;
        if (!st.redFired && readyHold >= T.pointReadyHold) {
          let ref = st.redHist[0];
          for (const r of st.redHist) {
            if (now - r.t >= 35) ref = r;
            else break;
          }
          if (ref && ref.t < now) {
            const dtRef = Math.max(30, now - ref.t);
            const grow = h.palm / (ref.palm || h.palm);
            const growRate = (grow - 1) / (dtRef / 1000);
            const dot = clamp(h.indexDir.x * ref.dx + h.indexDir.y * ref.dy, -1, 1);
            const rot = Math.acos(dot);
            const rotRate = rot / (dtRef / 1000);
            const thrustScale = grow >= T.redGrowRatio && growRate >= T.redGrowRate;
            const thrustDir = rot >= T.redRotate && rotRate >= T.redRotRate && ref.dy < -0.15;
            if (thrustScale || thrustDir) {
              events.push({ techId: 'red' });
              st.redFired = true;
            }
          }
        }
        if (statusPriority < 2) {
          statusPriority = 2;
          this.label = (readyHold >= T.pointReadyHold)
            ? (st.redFired ? '혁 발사됨 (손을 풀었다 다시)' : '조준: 혁 (찌르면 발사)')
            : '검지 조준 준비… (유지 후 찌르기)';
        }
      } else {
        if (st.pointT) { st.pointT = 0; st.redFired = false; st.redHist = []; }
      }

      /* ④ 허식 자 — 엄지끝·중지끝 핀치 유지 → 0.25초 안 큰 거리·속도로 튕김(스냅)만 발사 */
      if (pinchContact && !twistPose) {
        if (!st.pinchActive) {
          st.pinchActive = true; st.pinchHold = 0; st.pinchArmed = false;
        }
        st.pinchHold++;
        st.pinchLastT = now;
        st.pinchDistPrev = dTM;
        if (st.pinchHold >= T.pinchHoldFrames) st.pinchArmed = true;
        if (statusPriority < 2) {
          statusPriority = 2;
          this.label = st.pinchArmed ? '딱밥 준비: 허식 자 (튕기면 발사)' : '딱밥 준비…';
        }
      } else if (st.pinchActive) {
        const dtSince = Math.max(1, now - st.pinchLastT);
        const vel = (dTM - st.pinchDistPrev) / (dtSince / 1000);
        if (st.pinchArmed && dTM >= T.pinchApart && dtSince <= T.pinchSnapWindow && vel >= T.pinchSnapVel) {
          events.push({ techId: 'purple' });
          st.pinchArmed = false;
        }
        st.pinchActive = false; st.pinchHold = 0; st.pinchLastT = 0;
      }
    }

    // 우선순위: 무하한이 발동한 프레임엔 다른 기술 억제
    if (infinityFired) {
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].techId !== 'infinity') events.splice(i, 1);
      }
    }
  }

  /* ================================================================ */
  /*  료멘 스쿠나 — 해 · 팔 · 공간참 · 개 · 복마어주자 (v4 5대 영상 수인)  */
  /* ================================================================ */
  _updateSukuna({ H, events, now, T, seen }) {
    let statusPriority = 0;
    const setStatus = (p, text) => { if (p > statusPriority) { statusPriority = p; this.label = text; } };

    /* 화면 안의 살아있는 손만 (inFrame === false 는 화면 이탈) */
    const active = [];
    for (const o of H) {
      const h = o.info;
      const st = this._st(o.id);
      seen.add(o.id);
      st.lastSeen = now; st.missingSince = 0;
      if (h.inFrame === false) continue;
      active.push({ info: h, id: o.id, st });
    }

    /* 손별 히스토리 갱신 */
    for (const o of active) {
      const h = o.info, st = o.st;
      st.swipeHist.push({ t: now, x: h.sx, y: h.sy, cls: h.cls });
      while (st.swipeHist.length && now - st.swipeHist[0].t > 420) st.swipeHist.shift();
      if (h.closed) st.lastClosedAt = now;
    }

    /* ── ① 복마어주자(領) — A-프레임 삼각형 텐트 0.35초 유지 (최우선) ── */
    let shrineReady = false;
    const tentHands = active.filter((o) => isTentHand(o.info));
    if (tentHands.length >= 2) {
      for (let i = 0; i < tentHands.length && !shrineReady; i++) {
        for (let j = i + 1; j < tentHands.length; j++) {
          const a = tentHands[i], b = tentHands[j];
          if (a.id === b.id) continue;
          if (a.info.handedness && b.info.handedness && a.info.handedness === b.info.handedness) continue;
          const asp = a.info.aspect || b.info.aspect || 1.333;
          const wd = dist(a.info.wrist, b.info.wrist, asp);
          if (wd < T.aframeWristMin || wd > T.aframeWristMax) continue;
          const topTipDist = Math.min(
            dist(a.info.middleTip, b.info.middleTip, asp),
            dist(a.info.ringTip, b.info.ringTip, asp)
          );
          if (topTipDist > T.aframeTipMax) continue;
          if (wd < topTipDist * T.aframeTriangleRatio) continue;
          const cx = (a.info.palmCenter.x + b.info.palmCenter.x) / 2;
          const cy = (a.info.palmCenter.y + b.info.palmCenter.y) / 2;
          if (cx < T.aframeCenterXMin || cx > T.aframeCenterXMax) continue;
          if (cy < T.aframeCenterYMin || cy > T.aframeCenterYMax) continue;
          shrineReady = true;
          break;
        }
      }
    }
    let shrineFired = false;
    if (shrineReady) {
      if (!this.shrineHoldT) { this.shrineHoldT = now; this.shrineFired = false; }
      const hold = now - this.shrineHoldT;
      if (!this.shrineFired && hold >= T.shrineHold) {
        events.push({ techId: 'shrine', opts: { gesture: true } });
        this.shrineFired = true;
        shrineFired = true;
      }
      setStatus(6, this.shrineFired
        ? '복마어주자 전개!'
        : `복마어주자 A-프레임 인결… ${(hold / 1000).toFixed(1)}s / ${(T.shrineHold / 1000).toFixed(2)}s`);
      if (this.shrineFired && hold >= T.shrineMaxReadyMs) shrineReady = false;
    } else {
      this.shrineHoldT = 0;
      this.shrineFired = false;
    }

    /* ── ② 개(開 · 푸가) — 관대한 양손 활당기기 ── */
    let fugaFired = false;
    let fugaOpts = null;
    let fugaContext = false;
    const FU = this.fugaHist;
    if (!shrineReady && active.length >= 2) {
      const anchors = active.filter((o) => isFugaAnchor(o.info));
      const draws = active.filter((o) => o.info.cls !== 'prayer' && o.info.cls !== 'mr');
      fugaContext = anchors.length >= 1 && draws.length >= 2;
      if (now >= this.fugaCooldownUntil) {
        let done = false;
        for (const anchor of anchors) {
          if (done) break;
          for (const draw of draws) {
            if (done) break;
            if (draw.id === anchor.id) continue;
            if (anchor.info.handedness && draw.info.handedness && anchor.info.handedness === draw.info.handedness) continue;
            const key = anchor.id + '>' + draw.id;
            let hist = FU.get(key);
            if (!hist) { hist = []; FU.set(key, hist); }
            const asp = anchor.info.aspect || draw.info.aspect || 1.333;
            const d = Math.hypot(anchor.info.sx - draw.info.sx, (anchor.info.sy - draw.info.sy) / asp);
            hist.push({ t: now, d, drawOpen: isOpen4(draw.info) });
            while (hist.length && now - hist[0].t > T.fugaHistMax) hist.shift();
            let ref = null;
            for (const p of hist) {
              const age = now - p.t;
              if (age >= T.fugaMinRefAge && age <= T.fugaWindow) { ref = p; break; }
            }
            if (!ref) continue;
            const pull = d - ref.d;
            const pulledBefore = pull >= T.fugaReleasePull
              || hist.some((p) => (now - p.t) <= T.fugaWindow && (d - p.d) >= T.fugaReleasePull);
            const justOpen = isOpen4(draw.info) && hist.length >= 2 && hist[hist.length - 2].drawOpen === false;
            if (pull >= T.fugaPullDist || (justOpen && pulledBefore)) {
              fugaOpts = {
                pull: Math.max(pull, 0),
                release: justOpen && pull < T.fugaPullDist,
                dist: d,
                gesture: true
              };
              fugaFired = true;
              this.fugaCooldownUntil = now + T.fugaCooldown;
              FU.clear();
              done = true;
            }
          }
        }
      }
    }
    if (!fugaFired) {
      // 이번 프레임에 갱신되지 않은 쌍은 정리
      for (const [key, hist] of FU) {
        if (!hist.length || now - hist[hist.length - 1].t > 60) FU.delete(key);
      }
    }
    if (fugaContext && !fugaFired) {
      // 2손 감지 시 미러 프리뷰 문구 + 차지 오라
      this.chargeLevel = Math.max(this.chargeLevel, 1);
      for (const hist of FU.values()) {
        if (hist.length >= 2) {
          const dNow = hist[hist.length - 1].d;
          let ref = null;
          for (const p of hist) { const age = now - p.t; if (age >= T.fugaMinRefAge) { ref = p; break; } }
          if (ref && (dNow - ref.d) >= T.fugaPullDist * 0.5) this.chargeLevel = 2;
        }
      }
      setStatus(5, '개 준비 — 당겨서 발사!');
    }

    /* ── ③ 공간참(空) — 2지 즉시 스와이프 (대기 없음) ── */
    let spaceFired = false;
    let spaceOpts = null;
    if (!shrineReady && !fugaFired && now >= this.spaceCooldownUntil) {
      for (const o of active) {
        if (o.info.cls !== 'two') continue;
        const sw = this._buildSwipe(o.st.swipeHist, o.info.aspect || 1.333, now, T);
        if (sw) {
          spaceOpts = {
            angle: sw.angle, dist: sw.dist, speed: sw.speed, straight: sw.straight, gesture: true
          };
          this.spaceCooldownUntil = now + T.spaceCooldown;
          spaceFired = true;
          break;
        }
      }
    }
    if (spaceFired) {
      events.push({ techId: 'space', opts: spaceOpts });
    } else if (!fugaFired && active.some((o) => o.info.cls === 'two')) {
      setStatus(4, '공간참 준비: 2지로 쓱 그으세요!');
      this.chargeLevel = Math.max(this.chargeLevel, 0.5);
    }

    /* ── ④ 손별 판정 — 해(解) · 팔(捌) ── */
    for (const { info: h, id, st } of active) {
      const asp = h.aspect || 1.333;

      /* 해(解) — 검지 1개: 0.14초 유지 또는 옆·대각선 휘두름 */
      if (h.cls === 'point') {
        if (!st.pointStart) { st.pointStart = now; st.pointFired = false; st.pointHist = []; }
        // 자동 재장전: 발동 뒤 쿨다운이 지나고 같은 자세를 오래 유지해도 다시 쏠 수 있음
        if (st.pointFired && now >= st.dismantleCdUntil && now - (st.pointFiredAt || 0) >= T.dismantleRearm) {
          st.pointFired = false;
          st.pointStart = now;
          st.pointHist = [{ t: now, x: h.sx, y: h.sy }];
        }
        st.pointHist.push({ t: now, x: h.sx, y: h.sy });
        while (st.pointHist.length && now - st.pointHist[0].t > T.dismantleSwingSpan) st.pointHist.shift();
        const hold = now - st.pointStart;
        let mode = null;
        let move = null;
        if (!st.pointFired && now >= st.dismantleCdUntil) {
          let ref = null;
          for (const p of st.pointHist) { if (now - p.t >= 40) { ref = p; break; } }
          if (ref) {
            const dt = Math.max(1, now - ref.t) / 1000;
            const dxW = h.sx - ref.x;
            const dyW = -(h.sy - ref.y) / asp;          // 화면 위+
            const disp = Math.hypot(dxW, dyW);
            const speed = disp / dt;
            if (speed >= T.dismantleSwingSpeed && disp >= T.dismantleSwingMinMove) {
              mode = 'swing';
              move = { dirX: dxW / disp, dirY: dyW / disp, speed };
            }
          }
          if (!mode && hold >= T.dismantleHold) mode = 'hold';
        }
        if (mode && !shrineReady && !fugaFired && !spaceFired && !fugaContext) {
          const dirX = mode === 'swing' ? move.dirX : h.indexDir.x;
          const dirY = mode === 'swing' ? move.dirY : -h.indexDir.y; // 화면 위+ (indexDir.y 는 아래+)
          const angle = Math.atan2(dirY, dirX);
          events.push({
            techId: 'dismantle',
            opts: { dirX, dirY, angle, speed: move ? move.speed : 0, mode, gesture: true }
          });
          st.pointFired = true;
          st.pointFiredAt = now;
          st.dismantleCdUntil = now + T.dismantleCooldown;
          setStatus(3, mode === 'swing' ? '해(解) — 휘두름!' : '해(解) 발사!');
        } else if (!st.pointFired && !fugaContext) {
          setStatus(2, `검지 조준… ${(Math.min(hold, T.dismantleHold) / 1000).toFixed(2)}s / 0.14s`);
        }
      } else {
        st.pointStart = 0; st.pointFired = false; st.pointFiredAt = 0; st.pointHist = [];
      }

      /* 팔(捌) — 주먹/접힘 → 4~5손가락 활짝 펼침(0.45초 내) 또는 전진 버스트 */
      if (isOpen4(h)) {
        if (!st.openStart) { st.openStart = now; st.cleaveFired = false; st.openHist = []; }
        if (st.cleaveFired && now >= st.cleaveCdUntil) st.cleaveFired = false;
        st.openHist.push({ t: now, palm: h.palm });
        while (st.openHist.length && now - st.openHist[0].t > T.cleaveWindow) st.openHist.shift();
        const ready = now - st.openStart;
        let burst = false;
        if (st.lastClosedAt && now - st.lastClosedAt <= T.cleaveBurstWindow && st.openBurstConsumed !== st.lastClosedAt) burst = true;
        let forward = false;
        let ref = null;
        for (let i = st.openHist.length - 1; i >= 0; i--) {
          const p = st.openHist[i];
          const age = now - p.t;
          if (age >= T.cleaveMinRefAge && age <= T.cleaveWindow) { ref = p; break; }
        }
        if (ref && ref.t < now) {
          const dt = (now - ref.t) / 1000;
          const grow = h.palm / (ref.palm || h.palm);
          const growRate = (grow - 1) / dt;
          forward = grow >= T.cleaveGrow && growRate >= T.cleaveGrowRate;
        }
        if ((burst || (forward && ready >= T.cleaveHoldMin))
          && !st.cleaveFired && now >= st.cleaveCdUntil
          && !shrineReady && !fugaFired && !spaceFired) {
          events.push({
            techId: 'cleave',
            opts: { burst, gesture: true }
          });
          st.cleaveFired = true;
          st.cleaveCdUntil = now + T.cleaveCooldown;
          if (burst) st.openBurstConsumed = st.lastClosedAt;
          setStatus(3, burst ? '팔(捌) — 주먹→펼침!' : '팔(捌)!');
        } else if (!st.cleaveFired) {
          setStatus(1, '손바닥 감지 — 주먹에서 활짝 펴면 팔(捌)');
        }
      } else {
        st.openStart = 0; st.cleaveFired = false; st.openHist = [];
      }
    }

    /* ── ⑤ 우선순위 정리 (복마어주자 > 개 > 공간참 > 팔 > 해) ── */
    if (shrineFired) {
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].techId !== 'shrine') events.splice(i, 1);
      }
      this._resetHandPoses();
    } else if (fugaFired) {
      events.length = 0;
      events.push({ techId: 'fuga', opts: fugaOpts });
      this._resetHandPoses();
    } else if (spaceFired) {
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].techId !== 'space') events.splice(i, 1);
      }
      this._resetHandPoses();
    }
  }

  _resetHandPoses() {
    for (const st of this.handStates.values()) {
      st.pointStart = 0; st.pointFired = false; st.pointHist = [];
      st.openStart = 0; st.cleaveFired = false; st.openHist = [];
    }
  }

  /** 2지 스와이프 계산 (hist 안에서 cls==='two' 구간만) */
  _buildSwipe(hist, aspect, now, T) {
    if (!hist || hist.length < 2) return null;
    const last = hist[hist.length - 1];
    if (last.cls !== 'two') return null;
    let ref = null;
    for (let i = hist.length - 1; i >= 0; i--) {
      const p = hist[i];
      const age = now - p.t;
      if (p.cls !== 'two') break;
      if (age > T.spaceSwipeWindow) break;
      if (age >= 30) ref = p;
    }
    if (!ref) return null;
    const dt = last.t - ref.t;
    if (dt < 30) return null;
    let path = 0;
    for (let i = 1; i < hist.length; i++) {
      const p = hist[i], q = hist[i - 1];
      if (p.t <= ref.t) continue;
      if (p.cls !== 'two' || q.cls !== 'two') continue;
      path += Math.hypot(p.x - q.x, (p.y - q.y) / aspect);
    }
    const dxW = last.x - ref.x;
    const dyW = -(last.y - ref.y) / aspect;           // 화면 위+
    const disp = Math.hypot(dxW, dyW);
    if (!path) path = disp;
    if (path <= 1e-9) return null;
    const straight = disp / path;
    const speed = disp / (dt / 1000);
    const moved = disp >= T.spaceSwipeDist && dt <= T.spaceSwipeWindow;
    const fast = speed >= T.spaceSwipeSpeed && disp >= T.spaceSwipeMinMove;
    if (!(moved || fast)) return null;
    if (straight < T.spaceSwipeStraight) return null;
    return { angle: Math.atan2(dyW, dxW), dist: disp, speed, straight };
  }
}

/* ------------------------------------------------------------------ */
/*  HandTracker — 카메라 + MediaPipe + 미리보기                         */
/* ------------------------------------------------------------------ */
export class HandTracker {
  constructor({ video, previewCanvas, onGesture, onStatus, onPreviewText, onCharge }) {
    this.video = video;
    this.previewCanvas = previewCanvas;
    this.onGesture = onGesture || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onPreviewText = onPreviewText || (() => {});
    this.onCharge = onCharge || (() => {});

    this.characterId = 'gojo';
    this.status = 'off';
    this.running = false;
    this.landmarker = null;
    this.stream = null;
    this.rafId = 0;
    this._lastDetect = 0;
    this._lastVideoTime = -1;

    this.engine = new GestureEngine('gojo');
    this._lastCharge = 0;
    this.lastGestureLabel = '';
    this._lastPreviewText = '';
    this._lastLandmarks = [];
  }

  setCharacter(id) {
    this.characterId = id;
    this.engine.setCharacter(id);
    this._lastCharge = 0;
  }

  _emitStatus(status, message = '') {
    this.status = status;
    this.onStatus(status, message);
  }

  async start() {
    if (this.running || this.status === 'loading') return;
    const md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) {
      this._emitStatus('unsupported', '이 브라우저에서는 카메라를 사용할 수 없습니다. 하단 수인 버튼을 사용하세요.');
      return;
    }
    if (!window.isSecureContext) {
      this._emitStatus('unsupported', '카메라는 HTTPS 주소에서만 켜집니다. 하단 수인 버튼을 사용하세요.');
      return;
    }

    this._emitStatus('loading', '카메라 권한을 요청하는 중...');
    try {
      this.stream = await md.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 24, max: 30 }
        }
      });
    } catch (err) {
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.name === 'PermissionDeniedError');
      const notFound = err && (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError');
      if (denied) this._emitStatus('denied', '카메라 권한이 거부되었습니다. iPad 설정 > Safari > 카메라에서 허용하거나, 하단 수인 버튼을 사용하세요.');
      else if (notFound) this._emitStatus('denied', '카메라를 찾을 수 없습니다. 하단 수인 버튼을 사용하세요.');
      else this._emitStatus('error', '카메라를 열지 못했습니다: ' + (err && err.message ? err.message : err));
      return;
    }

    try {
      this.video.srcObject = this.stream;
      this.video.setAttribute('playsinline', '');
      this.video.muted = true;
      await this.video.play();
    } catch (err) {
      this._emitStatus('error', '카메라 영상을 재생하지 못했습니다.');
      this.stop();
      return;
    }

    // ---- MediaPipe 로드 ----
    this._emitStatus('loading', '손 인식 AI 모델을 불러오는 중...');
    try {
      const vision = await import(VISION_URL);
      const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
      let landmarker = null;
      try {
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.6,
          minHandPresenceConfidence: 0.6,
          minTrackingConfidence: 0.55
        });
      } catch (gpuErr) {
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.5
        });
      }
      this.landmarker = landmarker;
    } catch (err) {
      console.warn('[HandTracking] MediaPipe 로드 실패:', err);
      this._emitStatus('error', '손 인식 모델을 불러오지 못했습니다(오프라인/차단). 하단 수인 버튼을 사용하세요.');
      this.stop(true);
      return;
    }

    this.running = true;
    this.engine.reset();
    this._emitStatus('active', '손 인식을 켰습니다. 양손을 카메라에 보여주세요.');
    const loop = () => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      this._tick();
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(keepStatus = false) {
    this.running = false;
    if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = 0; }
    if (this.stream) {
      try { this.stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* noop */ }
      this.stream = null;
    }
    try { this.video.srcObject = null; } catch (e) { /* noop */ }
    if (this.landmarker) {
      try { this.landmarker.close(); } catch (e) { /* noop */ }
      this.landmarker = null;
    }
    this._lastLandmarks = [];
    this._clearPreview();
    if (this._lastCharge !== 0) { this._lastCharge = 0; this.onCharge(0); }
    if (!keepStatus) this._emitStatus('off', '');
    else this.status = 'off';
  }

  _clearPreview() {
    const c = this.previewCanvas;
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
  }

  /** 카메라 프레임 1장 처리 (약 24fps로 스로틀) */
  _tick() {
    if (!this.running || !this.landmarker) return;
    const now = performance.now();
    if (now - this._lastDetect < 40) return;
    const video = this.video;
    if (!video || video.readyState < 2 || video.videoWidth === 0) return;
    this._lastDetect = now;

    let result = null;
    try {
      if (video.currentTime === this._lastVideoTime) {
        this._drawPreview(null);
        return;
      }
      this._lastVideoTime = video.currentTime;
      result = this.landmarker.detectForVideo(video, now);
    } catch (err) {
      console.warn('[HandTracking] detect 오류:', err);
      return;
    }

    const landmarkLists = (result && result.landmarks) || [];
    const handedness = (result && (result.handedness || result.handednesses)) || [];
    const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 1.333;
    const infos = landmarkLists.map((lm, i) => {
      const info = classifyHand(lm, aspect);
      const hd = handedness[i];
      const cat = Array.isArray(hd) ? hd[0] : hd;
      let label = 'h' + i;
      if (cat) {
        const nm = cat.categoryName || cat.displayName;
        if (nm) label = nm;
        else if (cat.index === 0) label = 'Left';
        else if (cat.index === 1) label = 'Right';
      }
      info.handedness = label;
      return info;
    });

    this._lastLandmarks = landmarkLists;
    this._processGesture(infos);
    this._drawPreview(landmarkLists);
  }

  _processGesture(infos) {
    const now = performance.now();
    const events = this.engine.update(infos, now);

    for (const ev of events) {
      const tech = getTechnique(this.characterId, ev.techId);
      if (!tech) continue;
      const g = GESTURE_LIBRARY[tech.gestureId];
      this.lastGestureLabel = g ? g.short : ev.techId;
      this.onGesture(tech.id, ev.opts || null);
    }

    // 차지(개 활시위) 상태 콜백
    const charge = this.engine.chargeLevel || 0;
    if (charge !== this._lastCharge) {
      this._lastCharge = charge;
      this.onCharge(charge);
    }

    // 프리뷰 하단 1줄 상태 문구 (엔진 상태 우선)
    let text = '';
    if (!infos.length) text = '손을 카메라에 보여주세요';
    else if (this.engine.label && this.engine.label !== STATUS_IDLE) text = this.engine.label;
    else if (events.length && events[0].techId) {
      const tech = getTechnique(this.characterId, events[0].techId);
      const g = tech ? GESTURE_LIBRARY[tech.gestureId] : null;
      text = g && tech ? `${g.short} → ${tech.name}` : (tech ? tech.name : '');
    } else {
      const names = {
        open: '손바닥', fist: '주먹', three: '세 손가락', point: '검지', mr: '중지·약지',
        prayer: '중지·약지 합장', two: '검지+중지', other: '…'
      };
      text = `대기 · 감지: ${infos.map((i) => names[i.cls] || i.cls).join(' + ')}`;
    }
    this._previewStatus = text;
    if (text !== this._lastPreviewText) {
      this._lastPreviewText = text;
      this.onPreviewText(text);
    }
    this._drawPreview(this._lastLandmarks, text);
  }

  _drawPreview(landmarks, statusText) {
    const c = this.previewCanvas;
    if (!c) return;
    const ctx = c.getContext('2d');
    const W = c.width, H = c.height;
    ctx.save();
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.clearRect(0, 0, W, H);
    try {
      ctx.drawImage(this.video, 0, 0, W, H);
    } catch (e) { /* noop */ }
    ctx.restore();
    ctx.fillStyle = 'rgba(4,8,16,0.28)';
    ctx.fillRect(0, 0, W, H);

    if (landmarks && landmarks.length) {
      for (const lm of landmarks) {
        const pts = lm.map((p) => ({ x: (1 - p.x) * W, y: p.y * H }));
        ctx.strokeStyle = 'rgba(120,225,255,0.9)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (const [a, b] of CONNECTIONS) {
          ctx.moveTo(pts[a].x, pts[a].y);
          ctx.lineTo(pts[b].x, pts[b].y);
        }
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        for (const p of pts) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // 프리뷰 창 안쪽 하단 1줄 상태 표시 (작은 글씨)
    const txt = statusText || this._previewStatus || '대기';
    ctx.font = '600 9.5px -apple-system, "Apple SD Gothic Neo", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const tw = Math.min(W - 6, ctx.measureText(txt).width + 8);
    ctx.fillStyle = 'rgba(2,6,14,0.72)';
    ctx.fillRect((W - tw) / 2, H - 15, tw, 14);
    ctx.fillStyle = '#bfe9ff';
    ctx.fillText(txt, W / 2, H - 2, W - 8);
  }
}
