/*
 * JUJUTSU: AWAKENING — 손 인식 (iPad 전면 카메라 + MediaPipe HandLandmarker) · v2.0.0
 * ==============================================================================
 * · 양손 21관절을 실시간 추적해 손가락 폼/굽힘, 엄지·중지 접촉(딱밥), 꼬임,
 *   검지 궤적(허공 긋기 → 참격 각도), 2단계 활시위 상태머신을 판별합니다.
 * · v2.0.0 수인 9종 (사용자 지정):
 *   고죠  무하한 = 양손 다 활짝 펴서 카메라에 비추기
 *         창     = 한 손바닥 폈다가 주먹으로 접기 (open → fist)
 *         혁     = 검지 일자로 들었다가 삿대질하듯 찌르기 (point 유지 → thrust)
 *         허식 자 = 엄지 끝·중지 끝 붙였다가 딱밤 치듯 빠르게 튕기기 (snap)
 *         무량공처 = 엄지와 중지 꼬기 (교차/겹침)
 *   스쿠나 해     = 검지로 허공 긋기 (긋는 방향 벡터 → 참격 angle 전달)
 *         팔     = 손바닥을 펴서 손가락이 향한 쪽으로 상대 가리키기
 *         개     = 엄지·검지·중지 편 뒤 활시위 당기기 → 화살 잡은 손이 펴지면 발사
 *         복마어주자 = 양손 맞대되 검지·새끼 접고 중지·약지만 펴기
 * · 쿨타임·잠금 없음: 손을 풀거나(neutral) 다음 전환 동작이 들어오는 즉시 재발동합니다.
 *   전환(open→fist, 딱밥, 찌르기, 긋기, 활시위 놓기)은 전환 순간 곧바로 발동합니다.
 * · 카메라 권한 거부/미지원/오프라인 환경에서는 status 콜백으로 알리고,
 *   화면 하단의 수인 버튼 패드로 모든 기술을 그대로 체험할 수 있습니다.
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

/** 점 P에서 선분 AB까지의 거리 (aspect 보정) */
function pointSegDist(p, a, b, aspect = 1) {
  const px = p.x * aspect, py = p.y;
  const ax = a.x * aspect, ay = a.y;
  const bx = b.x * aspect, by = b.y;
  const vx = bx - ax, vy = by - ay;
  const len2 = vx * vx + vy * vy || 1e-9;
  const t = clamp(((px - ax) * vx + (py - ay) * vy) / len2, 0, 1);
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

/** 두 선분 AB, CD가 서로 '관통' 교차하는가 (끝점 접촉 제외 — 딱밥과 꼬임 구분용) */
function properIntersect(a, b, c, d, aspect = 1) {
  const ax = a.x * aspect, ay = a.y, bx = b.x * aspect, by = b.y;
  const cx = c.x * aspect, cy = c.y, dx = d.x * aspect, dy = d.y;
  const ccw = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const A = { x: ax, y: ay }, B = { x: bx, y: by }, C = { x: cx, y: cy }, D = { x: dx, y: dy };
  const d1 = ccw(C, D, A), d2 = ccw(C, D, B), d3 = ccw(A, B, C), d4 = ccw(A, B, D);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return false;
}

/** 손 하나(21 랜드마크) 분류 — v2 확장(손바닥 방향·방향벡터·접촉 거리 포함) */
export function classifyHand(lm, aspect = 1.333) {
  const wrist = lm[0];
  const palm = dist(wrist, lm[9], aspect) || 1e-4;
  const tipDist = (i) => dist(lm[i], wrist, aspect);
  const pip = [6, 10, 14, 18];
  const tips = [8, 12, 16, 20];
  const ext = [];
  for (let i = 0; i < 4; i++) {
    ext.push(tipDist(tips[i]) > tipDist(pip[i]) * 1.16);
  }
  const thumbExt = dist(lm[4], lm[5], aspect) > palm * 0.72;
  const spread = dist(lm[8], lm[20], aspect) / palm;
  const nExt = ext.filter(Boolean).length;
  const [indexExt, middleExt, ringExt, pinkyExt] = ext;
  const palmWidth = dist(lm[5], lm[17], aspect);
  const palmFacing = palmWidth / palm; // 클수록 손바닥이 카메라를 향함

  let cls = 'other';
  if (!indexExt && !middleExt && !ringExt && !pinkyExt) cls = 'fist';
  else if (nExt === 4) cls = 'open';
  else if (indexExt && !middleExt && !ringExt && !pinkyExt) cls = 'point';
  else if (indexExt && middleExt && !ringExt && !pinkyExt) cls = 'three';
  else if (!indexExt && middleExt && ringExt && !pinkyExt) cls = 'mr';

  // 방향 벡터 (raw 이미지 좌표계: x 오른쪽, y 아래 / aspect 보정)
  const idxLen = tipDist(8) || 1e-4;
  const indexDir = { x: ((lm[8].x - wrist.x) * aspect) / idxLen, y: (lm[8].y - wrist.y) / idxLen };
  const midLen = tipDist(12) || 1e-4;
  const fingerDir = { x: ((lm[12].x - wrist.x) * aspect) / midLen, y: (lm[12].y - wrist.y) / midLen };

  return {
    cls, ext, nExt, thumbExt, spread, palm, palmWidth, palmFacing,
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
  openFistWindow: 800,       // 창: open → fist 전환 허용 시간(ms)
  pointHoldMin: 130,         // 혁: 검지 유지 최소 시간(ms)
  pointGrowRatio: 1.13,      // 혁: 손이 카메라 쪽으로 커진 비율(찌르기)
  pointRotate: 0.45,         // 혁: 검지 방향 회전(rad)
  pinchTouch: 0.45,          // 딱밥: 엄지-중지 끝 접촉 (palm 대비)
  pinchApart: 0.80,          // 딱밥: 튕겨 벌어짐 (palm 대비)
  pinchSnapWindow: 380,      // 딱밥: 튕김 허용 시간(ms)
  twistDist: 0.50,           // 꼬임: 엄지-중지 끝 근접 (palm 대비)
  twistBeyond: 0.12,         // 꼬임: 엄지 끝이 중지 끝을 넘어선 거리 (palm 대비)
  strokeThreshold: 0.075,    // 해: 허공 긋기 최소 이동량 (화면 높이 비율)
  strokeIdleReset: 300,      // 해: 정지 시 기준점 재설정(ms)
  fugaAimTime: 220,          // 개: 활시위 조준 유지 → 당김 완료(ms)
  fugaPullDist: 0.10,        // 개: 양손 거리 증가량
  fugaReleaseGrace: 350,     // 개: 세 손가락을 접은 뒤 유예(ms)
  poseConfirm: 25,           // 같은 프레임 연속 최소 간격(ms)
  handLostReset: 220         // 손이 사라진 뒤 상태 초기화(ms)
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
    this.infHold = false;
    this.shrineHold = false;
    this.fuga = { state: 'idle', t: 0, dist0: 0, graceT: 0 };
    this.chargeLevel = 0;
    this.label = '';
    this.lastEvents = [];
  }

  _st(id) {
    let st = this.handStates.get(id);
    if (!st) {
      st = {
        openT: 0,
        pointT: 0, pointFired: false, pointBasePalm: 0, pointBaseDir: null,
        twist: false,
        pinch: false, pinchLastT: 0, pinchArmed: false,
        strokeAnchor: null, strokeLastPos: null, strokeLastT: 0,
        cleaveHold: false,
        missingSince: 0, lastSeen: 0
      };
      this.handStates.set(id, st);
    }
    return st;
  }

  _resetPoseTransient(st) {
    st.pointT = 0; st.pointFired = false; st.pointBasePalm = 0; st.pointBaseDir = null;
    st.twist = false;
    st.pinch = false; st.pinchArmed = false;
    st.strokeAnchor = null; st.strokeLastPos = null; st.strokeLastT = 0;
    st.cleaveHold = false;
  }

  _resetTransient(st) {
    st.openT = 0;
    this._resetPoseTransient(st);
  }

  /**
   * 카메라 1프레임 처리.
   * @param {Array} handsInfo classifyHand 결과 배열 (handedness 속성 포함)
   * @param {number} now performance.now() (ms)
   * @returns {Array<{techId:string, opts?:object}>} 이번 프레임에 발동할 기술 목록(중첩 가능)
   */
  update(handsInfo, now = (typeof performance !== 'undefined' ? performance.now() : 0)) {
    const T = GESTURE_TUNING;
    const events = [];
    const list = handsInfo || [];
    const H = list.map((h, i) => ({
      info: h,
      id: h.handedness || ('h' + i),
      aspect: h.aspect || 1.333
    }));
    const seen = new Set();
    this.chargeLevel = 0;
    this.label = '';

    const isOpen = (h) => h.nExt === 4;
    const isFist = (h) => h.nExt === 0;
    const isPoint = (h) => h.ext[0] && !h.ext[1] && !h.ext[2] && !h.ext[3];
    const isThree = (h) => h.ext[0] && h.ext[1] && !h.ext[2] && !h.ext[3] && h.thumbExt;
    const isMR = (h) => !h.ext[0] && h.ext[1] && h.ext[2] && !h.ext[3];
    const wristDist = (a, b) => dist(a.wrist, b.wrist, a.aspect || 1.333);

    const two = H.length >= 2 ? [H[0], H[1]] : null;

    if (this.characterId === 'gojo') {
      /* ① 무하한 — 양손 다 쫙 펴서 카메라에 비추기 */
      const bothOpen = !!two && isOpen(two[0].info) && isOpen(two[1].info);
      if (bothOpen) {
        if (!this.infHold) { this.infHold = true; events.push({ techId: 'infinity' }); }
      } else {
        this.infHold = false; // 손을 풀면 즉시 재무장
      }

      for (const { info: h, id } of H) {
        const st = this._st(id);
        seen.add(id); st.lastSeen = now; st.missingSince = 0;
        const asp = h.aspect || 1.333;

        /* ② 창 — 한 손바닥을 폈다가 주먹으로 접기 (open → fist) */
        if (isOpen(h)) st.openT = now;
        if (isFist(h) && st.openT && (now - st.openT) >= T.poseConfirm && (now - st.openT) <= T.openFistWindow) {
          events.push({ techId: 'blue' });
          st.openT = 0; // 다시 펴야 재발동 (잠금 없음)
        }

        /* ③ 혁 — 검지 일자 유지 → 삿대질 찌르기 (point → thrust) */
        if (isPoint(h)) {
          if (!st.pointT) {
            st.pointT = now; st.pointFired = false;
            st.pointBasePalm = h.palm;
            st.pointBaseDir = { x: h.indexDir.x, y: h.indexDir.y };
          } else if (!st.pointFired && (now - st.pointT) >= T.pointHoldMin) {
            const grow = h.palm / (st.pointBasePalm || h.palm);
            const base = st.pointBaseDir;
            const dir = h.indexDir;
            const rot = Math.acos(clamp(dir.x * base.x + dir.y * base.y, -1, 1));
            const upToForward = base.y < -0.15 && dir.y > base.y + 0.28 && rot > T.pointRotate;
            if (grow > T.pointGrowRatio || upToForward) {
              events.push({ techId: 'red' });
              st.pointFired = true;
            }
          }
        } else {
          st.pointT = 0; st.pointFired = false; st.pointBasePalm = 0; st.pointBaseDir = null;
        }

        /* ④ 허식 자 — 딱밥 / ⑤ 무량공처 — 엄지·중지 꼬기 */
        const lm = h.lm;
        if (lm) {
          const palm = h.palm || 1e-4;
          const dTM = dist(lm[4], lm[12], asp) / palm;
          const cross = properIntersect(lm[2], lm[4], lm[10], lm[12], asp);
          // 엄지 끝이 중지 끝을 "넘어선" 경우(꼬임) — 딱밥 접촉과 구분
          const mdx = (lm[12].x - lm[0].x) * asp, mdy = lm[12].y - lm[0].y;
          const mlen = Math.hypot(mdx, mdy) || 1e-4;
          const beyond = (((lm[4].x - lm[12].x) * asp) * mdx + (lm[4].y - lm[12].y) * mdy) / mlen / palm;
          const twistMatch = cross || (dTM < T.twistDist && beyond > T.twistBeyond);

          if (twistMatch) {
            if (!st.twist) { st.twist = true; events.push({ techId: 'void' }); }
            st.pinch = false; st.pinchArmed = false;
            this.label = '엄지·중지 꼬기 → 無量空處';
          } else {
            st.twist = false;
            if (dTM < T.pinchTouch) {
              // 엄지 끝·중지 끝 접촉 (딱밥 준비)
              if (!st.pinch) { st.pinch = true; st.pinchArmed = true; }
              st.pinchLastT = now;
              this.label = this.label || '딱밥 준비… (튕기면 茈)';
            } else if (st.pinch) {
              const quick = (now - st.pinchLastT) <= T.pinchSnapWindow;
              if (st.pinchArmed && quick && dTM > T.pinchApart) {
                events.push({ techId: 'purple' });
                st.pinchArmed = false;
              }
              if (dTM > T.pinchApart) st.pinch = false;
            }
          }
        }
      }
    } else {
      /* ---------------------------- 료멘 스쿠나 ---------------------------- */

      /* ⑨ 복마어주자 — 양손을 맞대되 검지·새끼는 접고 중지·약지만 펴기 */
      const bothPray = !!two && isMR(two[0].info) && isMR(two[1].info) && wristDist(two[0].info, two[1].info) < 0.5;
      if (bothPray) {
        if (!this.shrineHold) { this.shrineHold = true; events.push({ techId: 'shrine' }); }
      } else {
        this.shrineHold = false;
      }

      /* ⑧ 개 — 엄지·검지·중지 편 뒤 활시위 당기기(2단계) → 손이 펴지면 발사 */
      const threeH = H.filter((o) => isThree(o.info));
      const openH = H.find((o) => isOpen(o.info));
      const f = this.fuga;
      if (f.state === 'idle') {
        if (threeH.length >= 1) {
          f.state = 'aim'; f.t = now; f.graceT = 0;
          f.dist0 = threeH.length >= 2 ? wristDist(threeH[0].info, threeH[1].info) : 0;
        }
      } else if (f.state === 'aim') {
        if (threeH.length === 0) {
          f.state = 'idle';
        } else {
          const pulled = threeH.length >= 2 && wristDist(threeH[0].info, threeH[1].info) > Math.max(0.24, f.dist0 + T.fugaPullDist);
          if ((now - f.t) >= T.fugaAimTime || pulled) { f.state = 'drawn'; f.graceT = 0; }
        }
      } else if (f.state === 'drawn') {
        if (openH) {
          // 화살을 잡고 있던 손이 펴지는 순간 발사!
          events.push({ techId: 'fuga' });
          f.state = 'idle'; f.t = 0; f.graceT = 0;
          // 방금 편 손이 팔(cleave)로 오발되지 않도록, 손이 open을 벗어날 때까지 잠금
          const st = this._st(openH.id);
          st.cleaveHold = true;
        } else if (threeH.length === 0) {
          if (!f.graceT) f.graceT = now;
          if (now - f.graceT > T.fugaReleaseGrace) { f.state = 'idle'; f.graceT = 0; }
        } else {
          f.graceT = 0;
        }
      }
      this.chargeLevel = f.state === 'drawn' ? 2 : (f.state === 'aim' ? 1 : 0);
      if (this.chargeLevel === 2) this.label = '활시위 완료 — 손 펴면 開 발사!';
      else if (this.chargeLevel === 1) this.label = '활시위 당기는 중… (손 펴면 開)';

      let firedFuga = events.some((e) => e.techId === 'fuga');

      for (const { info: h, id } of H) {
        const st = this._st(id);
        seen.add(id); st.lastSeen = now; st.missingSince = 0;
        const asp = h.aspect || 1.333;

        /* ⑥ 해 — 검지손가락으로 허공 긋기 (긋는 방향 벡터 → 참격 각도) */
        if (isPoint(h)) {
          const tip = { x: h.indexTip.x * asp, y: h.indexTip.y };
          if (!st.strokeAnchor) {
            st.strokeAnchor = { x: tip.x, y: tip.y };
            st.strokeLastPos = { x: tip.x, y: tip.y };
            st.strokeLastT = now;
          } else {
            const moved = Math.hypot(tip.x - st.strokeLastPos.x, tip.y - st.strokeLastPos.y);
            if (moved > 0.008) { st.strokeLastPos.x = tip.x; st.strokeLastPos.y = tip.y; st.strokeLastT = now; }
            if (now - st.strokeLastT > T.strokeIdleReset) {
              st.strokeAnchor.x = tip.x; st.strokeAnchor.y = tip.y;
            }
            const dx = tip.x - st.strokeAnchor.x;
            const dy = tip.y - st.strokeAnchor.y;
            if (Math.hypot(dx, dy) > T.strokeThreshold) {
              // 화면(거울 미리보기) 기준: 사용자 시야 오른쪽 = -raw dx, 위 = -raw dy
              const angle = Math.atan2(-dy, -dx);
              events.push({ techId: 'dismantle', opts: { angle } });
              st.strokeAnchor.x = tip.x; st.strokeAnchor.y = tip.y;
            }
          }
        } else {
          st.strokeAnchor = null; st.strokeLastPos = null; st.strokeLastT = 0;
        }

        /* ⑦ 팔 — 손바닥을 펴서 손가락 있는 쪽으로 상대 가리키기 */
        const palmPointing = isOpen(h) && h.palmFacing > 0.45 && h.fingerDir.y < -0.05;
        if (palmPointing) {
          if (!st.cleaveHold && !firedFuga) {
            st.cleaveHold = true;
            events.push({ techId: 'cleave' });
          }
        } else {
          st.cleaveHold = false;
        }
      }
    }

    /* 사라진 손 상태 정리: 손이 화면에서 사라지면 포즈 기반 상태는 즉시 해제(재무장),
       짧게 놓친 뒤 돌아와도 전환 동작(펴기→접기 window 등)은 openT 로만 유지된다. */
    for (const [id, st] of this.handStates) {
      if (seen.has(id)) continue;
      if (!st.missingSince) {
        st.missingSince = now;
        this._resetPoseTransient(st);
      }
      if (now - st.missingSince > T.handLostReset) this._resetTransient(st);
      if (now - st.lastSeen > 5000) this.handStates.delete(id);
    }

    // 같은 프레임 중복 전환 이벤트 정리 (창·혁·딱밥·발사는 1회만; 해는 여러 각도 허용)
    const dedup = [];
    const once = new Set();
    for (const ev of events) {
      if (ev.techId === 'dismantle') { dedup.push(ev); continue; }
      if (once.has(ev.techId)) continue;
      once.add(ev.techId);
      dedup.push(ev);
    }

    this.lastEvents = dedup;
    return dedup;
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
    this._lastStatusEmit = 0;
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
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.5
        });
      } catch (gpuErr) {
        landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.45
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
    this._drawPreview(landmarkLists);
    this._processGesture(infos);
  }

  _processGesture(infos) {
    const now = performance.now();
    const events = this.engine.update(infos, now);

    // 기술 발동 (전환 순간 즉시 · 중첩 가능 · 잠금 없음)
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

    // 프리뷰 텍스트
    let text = '';
    if (!infos.length) text = '손을 카메라에 보여주세요';
    else if (this.engine.label) text = this.engine.label;
    else if (events.length && events[0].techId) {
      const tech = getTechnique(this.characterId, events[0].techId);
      const g = tech ? GESTURE_LIBRARY[tech.gestureId] : null;
      text = g && tech ? `${g.short} → ${tech.name}` : (tech ? tech.name : '');
    } else {
      const names = { open: '손바닥', fist: '주먹', three: '세 손가락', point: '검지', mr: '중지·약지', other: '…' };
      text = `감지: ${infos.map((i) => names[i.cls] || i.cls).join(' + ')}`;
    }
    if (text !== this._lastPreviewText) {
      this._lastPreviewText = text;
      this.onPreviewText(text);
    }
  }

  _drawPreview(landmarks) {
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
  }
}
