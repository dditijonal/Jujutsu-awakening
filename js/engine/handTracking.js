/*
 * JUJUTSU: AWAKENING — 손 인식 (iPad 전면 카메라 + MediaPipe HandLandmarker) · v3.0.0
 * ==============================================================================
 * v3.0.0 — 수인 9종 "오발 제로 · 완전 상호 배타" 전면 재설계
 *  · 손가락 상태 벡터: 엄지·검지·중지·약지·소지 개별 straight/curl/bend/tipDistance 를 계산하고
 *    "확실히 폄(extended)" · "확실히 접힘(curled)" 만 인정합니다. (어중간한 상태는 무시)
 *  · 명시적 상태 머신 + 우선순위 테이블:
 *    고죠  무하한  = 양손 모두 5손가락 확실히 폄 + 손바닥 정면 + 0.35초 유지
 *          창      = 한 손 5손가락 확실히 폄(유지) → 5손가락 확실히 접힌 주먹(fist) 전환 순간 1회
 *          혁      = 검지 1개만 확실히 폄(엄지·중지·약지·소지 접힘) 유지 → READY →
 *                    짧은 시간(≈80ms) 안에 손 크기 급증/방향 급회전이 감지될 때만 발사 (오발 금지)
 *          허식 자 = 엄지 끝·중지 끝 확실히 맞닿은 핀치 유지 → 0.25초 안에 큰 거리·속도로 튕김(스냅)만 발사
 *          무량공처 = 엄지·중지 끝·마디 교차/밀착 + 검지·약지·소지 접힘 + 0.45초 유지
 *    스쿠나 해     = 검지 1개만 확실히 폄 + 빠르고 곧은 직선 긋기(거리·속도·직선도 ≥ 0.72) 완료 시 angle 전달
 *          팔     = 한 손 5손가락 확실히 폄 + 손가락이 상대를 향해 명확히 뻗음 (해/개/복마어주자와 배타)
 *          개     = 엄지·검지·중지 3개만 확실히 폄(약지·소지 접힘) → 2단계 차지 확정 → 손이 확실히 펴지는 순간만
 *          복마어주자 = 양손 손목 밀착 + 양손 모두 중지·약지만 펴고 검지·소지는 접힘 + 0.4초 유지
 *  · 카메라 프리뷰 하단 1줄 상태 표시 (조준: 혁 (찌르면 발사) / 당김: 개 (펴면 발사) / 대기 ...)
 *  · 쿨타임·잠금 UI 없음. 기술 간 글로벌 0.5초 딜레이는 techniques.js 의 CastGate 가 담당합니다.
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
function dist(a, b, aspect = 1) {
  const dx = (a.x - b.x) * aspect;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

/** 세 점 a-b-c 의 b 에서의 굽힘 각(rad, 0 = 일직선) */
function bendAngle(a, b, c, aspect = 1) {
  const ax = (a.x - b.x) * aspect, ay = a.y - b.y;
  const cx = (c.x - b.x) * aspect, cy = c.y - b.y;
  const la = Math.hypot(ax, ay) || 1e-9, lc = Math.hypot(cx, cy) || 1e-9;
  const cos = clamp((ax * cx + ay * cy) / (la * lc), -1, 1);
  return Math.PI - Math.acos(cos); // 0 = 일직선(폄), π = 완전히 접혀 되돌아옴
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

/**
 * 손 하나(21 랜드마크) — v3 엄격 분류.
 * 엄지·검지·중지·약지·소지의 straight(직선도 0~1), curl(0~1.5), bend, tipDistance(손목 기준) 를
 * 모두 계산해 fingerState 벡터로 돌려줍니다.
 */
export function classifyHand(lm, aspect = 1.333) {
  const wrist = lm[0];
  const palm = dist(wrist, lm[9], aspect) || 1e-4;
  const fingerState = {};
  const ext = [];

  for (const key of ['index', 'middle', 'ring', 'pinky']) {
    const [mI, pI, dI, tI] = FINGER_IDS[key];
    const mcp = lm[mI], pip = lm[pI], dip = lm[dI], tip = lm[tI];
    const s1 = dist(mcp, pip, aspect), s2 = dist(pip, dip, aspect), s3 = dist(dip, tip, aspect);
    const chain = s1 + s2 + s3 || 1e-9;
    const straight = dist(mcp, tip, aspect) / chain;          // 1.0 = 완전히 폄
    const bendPip = bendAngle(mcp, pip, dip, aspect);
    const bendDip = bendAngle(pip, dip, tip, aspect);
    const tipFromWrist = dist(tip, wrist, aspect) / palm;      // 손 크기 대비 손끝 거리
    const pipFromWrist = dist(pip, wrist, aspect) / palm;
    const curl = clamp((1 - straight) * 1.15, 0, 1.5);
    const extended = straight > 0.84 && bendDip < 1.05 && tipFromWrist > pipFromWrist * 1.18;
    const curled = straight < 0.58 || (bendPip > 1.35 && bendDip > 1.2);
    fingerState[key] = {
      extended, curled, straight, curl, bendPip, bendDip, tipFromWrist, pipFromWrist,
      tip, pip, mcp
    };
    ext.push(extended);
  }

  // ---- 엄지 ----
  const t1 = lm[1], t2 = lm[2], t3 = lm[3], t4 = lm[4];
  const tChain = dist(t1, t2, aspect) + dist(t2, t3, aspect) + dist(t3, t4, aspect) || 1e-9;
  const thumbStraight = dist(t1, t4, aspect) / tChain;
  const thumbReach = dist(t4, lm[5], aspect) / palm; // 검지 밑 관절에서 엄지끝까지 (손 크기 대비)
  const thumbExt = thumbReach > 0.72 && thumbStraight > 0.72;
  const thumbCurled = thumbReach < 0.56;
  fingerState.thumb = { extended: thumbExt, curled: thumbCurled, straight: thumbStraight, reach: thumbReach, tip: t4 };

  const [indexExt, middleExt, ringExt, pinkyExt] = ext;
  const nExt = ext.filter(Boolean).length;
  const spread = dist(lm[8], lm[20], aspect) / palm;
  const palmWidth = dist(lm[5], lm[17], aspect);
  const palmFacing = palmWidth / palm; // 클수록 손바닥이 카메라 정면

  // ---- 엄격 포즈 (확실히 폄 + 확실히 접힘만 인정, 어중간한 상태는 other) ----
  let cls = 'other';
  const f = fingerState;
  if (indexExt && middleExt && ringExt && pinkyExt && thumbExt) cls = 'open';
  else if (!indexExt && !middleExt && !ringExt && !pinkyExt && thumbCurled) cls = 'fist';
  else if (indexExt && !middleExt && !ringExt && !pinkyExt && thumbCurled) cls = 'point';
  else if (indexExt && middleExt && !ringExt && !pinkyExt && thumbExt) cls = 'three';
  else if (!indexExt && middleExt && ringExt && !pinkyExt && thumbCurled) cls = 'mr';

  const idxLen = dist(lm[8], wrist, aspect) || 1e-4;
  const indexDir = { x: ((lm[8].x - wrist.x) * aspect) / idxLen, y: (lm[8].y - wrist.y) / idxLen };
  const midLen = dist(lm[12], wrist, aspect) || 1e-4;
  const fingerDir = { x: ((lm[12].x - wrist.x) * aspect) / midLen, y: (lm[12].y - wrist.y) / midLen };

  return {
    cls, ext, nExt, thumbExt, thumbCurled, spread, palm, palmWidth, palmFacing,
    fingerState,
    indexDir, fingerDir,
    wrist, indexTip: lm[8], middleTip: lm[12], thumbTip: lm[4],
    palmCenter: {
      x: (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5,
      y: (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5
    },
    lm, aspect
  };
}

/* ================================================================== */
/*  GestureEngine (순수 로직 — Node 단위 검사 가능, DOM/MediaPipe 의존 없음)   */
/* ================================================================== */
export const GESTURE_TUNING = {
  /* 공통 */
  handLostReset: 220,        // 손이 사라진 뒤 상태 초기화(ms)
  /* 고죠 — 무하한 */
  infinityHold: 350,         // 양손 활짝 + 손바닥 정면 유지 시간(ms)
  infinityMinPalmFacing: 0.72,
  infinityMinSep: 0.11,      // 두 손바닥 중심 최소 간격(겹침 금지)
  /* 고죠 — 창 */
  openHoldMin: 55,           // 5손가락 확실히 편 상태 최소 유지(ms)
  openMinFrames: 2,
  openFistWindow: 800,       // 편 상태 → 주먹 전환 허용 시간(ms)
  /* 고죠 — 혁 */
  pointReadyHold: 180,       // 검지 1개 유지 → READY 까지(ms)
  redMotionWindow: 110,      // 찌르기 급변 비교 창(ms)
  redGrowRatio: 1.14,        // 이 창 안에서 손 크기 급증 비율
  redGrowRate: 2.4,          // 초당 증가율 (느린 접근 차단)
  redRotate: 0.5,            // 검지 방향 급회전(rad)
  redRotRate: 3.0,           // 초당 회전율
  /* 고죠 — 허식 자 */
  pinchTouch: 0.30,          // 엄지 끝·중지 끝 접촉 (palm 대비)
  pinchApart: 0.80,          // 튕겨 벌어진 거리 (palm 대비)
  pinchHoldFrames: 2,        // 핀치 유지 최소 프레임
  pinchSnapWindow: 250,      // 접촉 후 튕김 허용 시간(ms) — 0.25초 이내
  pinchSnapVel: 5.0,         // 거리 증가 속도(palm/초) — 작은 흔들림 차단
  /* 고죠 — 무량공처 */
  twistDist: 0.50,
  twistBeyond: 0.12,
  voidHold: 450,             // 교차/밀착 지속 홀드(ms)
  /* 스쿠나 — 해 */
  strokeMinDist: 0.11,       // 최소 긋기 이동량(화면 비율, aspect 보정)
  strokeMinVel: 0.35,        // 최소 긋기 속도(/초)
  strokeStraight: 0.72,      // 직선도(이동량/경로 길이) ≥ 0.72
  strokeIdleReset: 260,      // 정지 시 기준점 재설정(ms)
  /* 스쿠나 — 팔 */
  cleavePalmFacing: 0.60,
  cleavePointUp: -0.15,      // fingerDir.y < -0.15 → 손가락이 위/상대 방향
  /* 스쿠나 — 개 */
  fugaAimTime: 220,
  fugaPullDist: 0.10,
  fugaReleaseGrace: 350,
  /* 스쿠나 — 복마어주자 */
  shrineWristDist: 0.5,
  shrineHold: 400
};

const STATUS_IDLE = '대기';
const TECH_LABEL = {
  infinity: '무하한', blue: '창', red: '혁', purple: '허식 자', void: '무량공처',
  dismantle: '해', cleave: '팔', fuga: '개', shrine: '복마어주자'
};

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
    this.fuga = { state: 'idle', t: 0, dist0: 0, graceT: 0 };
    this.chargeLevel = 0;
    this.label = STATUS_IDLE; // 프리뷰 하단 1줄 상태 문구
    this.lastEvents = [];
    this.lastNow = 0;
  }

  _st(id) {
    let st = this.handStates.get(id);
    if (!st) {
      st = {
        missingSince: 0, lastSeen: 0, openFrames: 0,
        openT: 0, openFramesCount: 0,
        pointT: 0, redFired: false, redHist: [],
        pinchActive: false, pinchHold: 0, pinchLastT: 0, pinchDistPrev: 0, pinchArmed: false,
        twistT: 0, voidFired: false,
        stroke: null,
        cleaveHold: false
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
  }

  _resetTransient(st) {
    st.openFrames = 0;
    this._resetPoseTransient(st);
  }

  /** 엄지끝-중지끝 거리 / palm, 꼬임(교차·넘어섬) 판정 */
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
    const list = handsInfo || [];
    const H = list.map((h, i) => ({ info: h, id: h.handedness || ('h' + i), aspect: h.aspect || 1.333 }));
    const seen = new Set();
    this.chargeLevel = 0;
    this.label = STATUS_IDLE;
    this.lastNow = now;

    const wristDist = (a, b) => dist(a.wrist, b.wrist, a.aspect || 1.333);
    const isOpenS = (h) => h.cls === 'open';
    const isFistS = (h) => h.cls === 'fist';
    const isPointS = (h) => h.cls === 'point';
    const isThreeS = (h) => h.cls === 'three';
    const isMRS = (h) => h.cls === 'mr';
    const h0 = H[0] ? H[0].info : null;
    const h1 = H[1] ? H[1].info : null;
    const two = H.length >= 2 ? [H[0], H[1]] : null;

    if (this.characterId === 'gojo') {
      this._updateGojo({ H, two, events, now, T, seen, wristDist });
    } else {
      this._updateSukuna({ H, two, events, now, T, seen, wristDist, isOpenS, isPointS, isThreeS, isMRS });
    }

    /* 사라진 손 상태 정리 */
    for (const [id, st] of this.handStates) {
      if (seen.has(id)) continue;
      if (!st.missingSince) {
        st.missingSince = now;
        this._resetPoseTransient(st);
      }
      if (now - st.missingSince > T.handLostReset) this._resetTransient(st);
      if (now - st.lastSeen > 5000) this.handStates.delete(id);
    }

    // 같은 프레임 중복 정리 (해는 각도가 다르면 허용하지만 같은 프레임 1개만)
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
  /*  고죠 사토루 — 무하한 · 창 · 혁 · 허식 자 · 무량공처                 */
  /* ================================================================ */
  _updateGojo({ H, two, events, now, T, seen }) {
    const isOpenS = (h) => h.cls === 'open';
    const isFistS = (h) => h.cls === 'fist';
    const isPointS = (h) => h.cls === 'point';

    /* ① 무하한 (最高 우선순위) — 양손 모두 5손가락 확실히 폄 + 손바닥 정면 + 겹침 금지 + 0.35초 유지 */
    let infReady = false;
    if (two) {
      const a = two[0].info, b = two[1].info;
      const sep = dist(a.palmCenter, b.palmCenter, a.aspect || 1.333);
      infReady = isOpenS(a) && isOpenS(b)
        && a.palmFacing >= T.infinityMinPalmFacing && b.palmFacing >= T.infinityMinPalmFacing
        && sep >= T.infinityMinSep;
      // 두 손이 같은 손으로 오인(handedness 중복)된 경우 금지
      if (two[0].id === two[1].id) infReady = false;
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

    let statusPriority = this.label !== STATUS_IDLE ? 3 : 0; // 무하한 문구 우선
    if (this.label === STATUS_IDLE) statusPriority = 0;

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
          // 약 80~120ms 전 기록과 비교
          let ref = st.redHist[0];
          for (const r of st.redHist) {
            if (now - r.t >= 35) ref = r; // 직전 프레임(약 40~45ms 전)과 비교 → 느린 이동은 속도 미달로 차단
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
  /*  료멘 스쿠나 — 해 · 팔 · 개 · 복마어주자                            */
  /* ================================================================ */
  _updateSukuna({ H, two, events, now, T, seen, wristDist, isOpenS, isPointS, isThreeS, isMRS }) {
    let statusPriority = 0;
    const setStatus = (p, text) => { if (p > statusPriority) { statusPriority = p; this.label = text; } };

    /* ④ 복마어주자 (최우선) — 양손 손목 밀착 + 양손 모두 중지·약지만 확실히 폄 + 0.4초 유지 */
    let shrineReady = false;
    if (two) {
      const a = two[0].info, b = two[1].info;
      shrineReady = isMRS(a) && isMRS(b) && two[0].id !== two[1].id && wristDist(a, b) < T.shrineWristDist;
    }
    let shrineFired = false;
    if (shrineReady) {
      if (!this.shrineHoldT) { this.shrineHoldT = now; this.shrineFired = false; }
      const hold = now - this.shrineHoldT;
      if (!this.shrineFired && hold >= T.shrineHold) {
        events.push({ techId: 'shrine' });
        this.shrineFired = true; shrineFired = true;
      }
      setStatus(4, this.shrineFired ? '복마어주자 전개!' : `복마어주자 집중… ${(hold / 1000).toFixed(1)}s`);
    } else {
      this.shrineHoldT = 0; this.shrineFired = false;
    }

    /* ③ 개 — 엄지·검지·중지 3개만 확실히 폄 → 2단계 차지 확정 → 화살 잡은 손이 확실히 펴지는 순간만 */
    const threeH = H.filter((o) => isThreeS(o.info));
    const openH = H.find((o) => isOpenS(o.info));
    const f = this.fuga;
    if (f.state === 'idle') {
      if (threeH.length >= 1) {
        f.state = 'aim'; f.t = now; f.graceT = 0;
        f.dist0 = threeH.length >= 2 ? wristDist(threeH[0].info, threeH[1].info) : 0;
      }
    } else if (f.state === 'aim') {
      if (threeH.length === 0) {
        f.state = 'idle'; f.t = 0;
      } else {
        const pulled = threeH.length >= 2 && wristDist(threeH[0].info, threeH[1].info) > Math.max(0.24, f.dist0 + T.fugaPullDist);
        if ((now - f.t) >= T.fugaAimTime || pulled) { f.state = 'drawn'; f.graceT = 0; }
      }
    } else if (f.state === 'drawn') {
      if (openH) {
        events.push({ techId: 'fuga' });
        f.state = 'idle'; f.t = 0; f.graceT = 0;
        const st = this._st(openH.id);
        st.cleaveHold = true; // 방금 편 손이 팔(해·팔)로 오발되지 않도록 open 을 벗어날 때까지 잠금
      } else if (threeH.length === 0) {
        if (!f.graceT) f.graceT = now;
        if (now - f.graceT > T.fugaReleaseGrace) { f.state = 'idle'; f.t = 0; f.graceT = 0; }
      } else {
        f.graceT = 0;
      }
    }
    this.chargeLevel = f.state === 'drawn' ? 2 : (f.state === 'aim' ? 1 : 0);
    if (f.state === 'drawn') setStatus(3, '당김: 개 (손 펴면 발사)');
    else if (f.state === 'aim') setStatus(2, '개 조준 중… (3손가락 유지·당기기)');

    const firedFuga = events.some((e) => e.techId === 'fuga');

    for (const { info: h, id } of H) {
      const st = this._st(id);
      seen.add(id); st.lastSeen = now; st.missingSince = 0;
      const asp = h.aspect || 1.333;

      /* ① 해 — 검지 1개만 확실히 폄 + 빠르고 곧은 직선 긋기 완료 시 angle */
      if (isPointS(h)) {
        const tip = { x: h.indexTip.x * asp, y: h.indexTip.y };
        if (!st.stroke) {
          st.stroke = { anchor: { ...tip }, last: { ...tip }, lastT: now, pathLen: 0, dir: null, fired: false };
        }
        const s = st.stroke;
        const move = Math.hypot(tip.x - s.last.x, tip.y - s.last.y);
        const dt = Math.max(1, now - s.lastT);
        if (move > 0.004) {
          const vel = move / (dt / 1000);
          const dir = { x: (tip.x - s.last.x) / move, y: (tip.y - s.last.y) / move };
          if (s.dir && (dir.x * s.dir.x + dir.y * s.dir.y) < -0.2) {
            // 방향 역전 → 직전 점에서 새 긋기 시작 (연속 번갈아 긋기 허용)
            s.anchor = { ...s.last }; s.pathLen = 0; s.fired = false; s.dir = null;
          }
          s.pathLen += move;
          const dx = tip.x - s.anchor.x, dy = tip.y - s.anchor.y;
          const disp = Math.hypot(dx, dy);
          if (!s.dir) s.dir = dir;
          if (!s.fired && disp >= T.strokeMinDist && vel >= T.strokeMinVel && disp / s.pathLen >= T.strokeStraight) {
            const angle = Math.atan2(-dy, -dx);
            events.push({ techId: 'dismantle', opts: { angle } });
            s.fired = true; s.dir = dir;
            s.anchor = { ...tip }; s.pathLen = 0; // 다음 긋기는 새 기준점
          }
          s.last = { ...tip }; s.lastT = now;
        } else if (now - s.lastT > T.strokeIdleReset) {
          s.anchor = { ...tip }; s.last = { ...tip }; s.pathLen = 0; s.fired = false; s.dir = null; s.lastT = now;
        }
        setStatus(2, s.fired ? '해 발사됨 (다시 빠르게 긋기)' : '해 준비: 검지로 빠르게 직선 긋기');
      } else {
        st.stroke = null;
      }

      /* ② 팔 — 한 손 5손가락 확실히 폄 + 손가락이 상대를 향해 명확히 뻗음 (해/개/복마어주자와 배타) */
      const palmPointing = isOpenS(h) && h.palmFacing >= T.cleavePalmFacing && h.fingerDir.y < T.cleavePointUp;
      if (palmPointing) {
        if (!st.cleaveHold && !firedFuga && !shrineFired && f.state !== 'drawn') {
          st.cleaveHold = true;
          events.push({ techId: 'cleave' });
        }
      } else {
        st.cleaveHold = false;
      }
      if (palmPointing && !st.cleaveHold && statusPriority < 1) setStatus(1, '팔 발사됨 (손을 내렸다 다시 가리키기)');
    }

    if (shrineFired) {
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].techId !== 'shrine') events.splice(i, 1);
      }
    }
  }
}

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

    // 기술 발동 (전환 순간 · 글로벌 0.5초 딜레이는 TechniqueSystem.cast 가 판정)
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
      const names = { open: '손바닥', fist: '주먹', three: '세 손가락', point: '검지', mr: '중지·약지', other: '…' };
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
