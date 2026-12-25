/*
 * JUJUTSU: AWAKENING — 손 인식 (iPad 전면 카메라 + MediaPipe HandLandmarker)
 * ==============================================================================
 * · 양손 21관절을 실시간 추적해 손가락 폄/굽힘, 손 간 거리, 교차 각도로 수인(手印)을 판별합니다.
 * · 판별된 수인은 캐릭터 설정(characters.js)의 gestureId와 매칭되어 기술이 발동됩니다.
 *   (쿨타임 없음 — 같은 포즈를 유지하면 1회 발동, 포즈를 풀거나 바꾸면 다시 발동할 수 있습니다.)
 * · 카메라 권한 거부/미지원/오프라인(CDN 차단) 환경에서는 status 콜백으로 알리고,
 *   화면 하단의 수인 버튼 패드로 모든 기술을 그대로 체험할 수 있습니다.
 */
import { techniqueForGesture, GESTURE_LIBRARY } from '../config/characters.js';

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

function dist(a, b, aspect = 1) {
  const dx = (a.x - b.x) * aspect;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

/** 손 하나(21 랜드마크) 분류 */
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
  const thumbExt = dist(lm[4], lm[5], aspect) > palm * 0.82;
  const spread = dist(lm[8], lm[20], aspect) / palm;
  const nExt = ext.filter(Boolean).length;
  const [indexExt, middleExt, ringExt, pinkyExt] = ext;

  let cls = 'other';
  if (indexExt && middleExt && !ringExt && !pinkyExt) cls = 'v';
  else if (!indexExt && !middleExt && !ringExt && !pinkyExt) cls = 'fist';
  else if (indexExt && !middleExt && !ringExt && !pinkyExt) cls = 'point';
  else if (nExt === 4 && !thumbExt && spread < 0.78) cls = 'knife';
  else if (nExt >= 3 && thumbExt) cls = 'open';
  else if (nExt === 4 && spread >= 0.78) cls = 'open';

  return {
    cls,
    ext, nExt, thumbExt, spread,
    wrist, palm,
    indexTip: lm[8], middleTip: lm[12],
    palmCenter: {
      x: (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5,
      y: (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5
    }
  };
}

/** 양손 분류 결과 → 수인 ID (없으면 null) */
export function recognizeGesture(handsInfo, characterId) {
  if (!handsInfo || handsInfo.length === 0) return null;
  const sorted = [...handsInfo].sort((a, b) => a.wrist.x - b.wrist.x);
  const A = sorted[0], B = sorted[1] || null;

  if (B) {
    const d = dist(A.wrist, B.wrist, 1.333);
    // 교차 판정: 손목 좌우 순서와 검지 끝 좌우 순서가 뒤바뀜
    const crossed = (A.wrist.x - B.wrist.x) * (A.indexTip.x - B.indexTip.x) < 0;
    const close = d < 0.40;

    if (characterId === 'gojo') {
      if (A.cls === 'v' && B.cls === 'v' && (close || crossed)) return 'both_v';
      if (A.cls === 'open' && B.cls === 'open' && d < 0.34) return 'both_open';
    } else {
      if (A.cls === 'knife' && B.cls === 'knife' && (close || crossed)) return 'both_knife';
      if (A.cls === 'open' && B.cls === 'open' && d < 0.34) return 'both_open';
      if (((A.cls === 'fist' && B.cls === 'point') || (A.cls === 'point' && B.cls === 'fist')) && d > 0.36) return 'bow';
    }
    // 양손이 있지만 조합이 맞지 않으면 한 손 제스처로 폴백
  }

  // ---- 한 손 제스처 ----
  const singles = B ? [A.cls, B.cls] : [A.cls];
  if (characterId === 'gojo') {
    if (singles.includes('v')) return 'v';
    if (singles.includes('open')) return 'open';
    if (singles.includes('fist')) return 'fist';
  } else {
    if (singles.includes('knife')) return 'knife';
  }
  return null;
}

/* ------------------------------------------------------------------ */
export class HandTracker {
  constructor({ video, previewCanvas, onGesture, onStatus, onPreviewText }) {
    this.video = video;
    this.previewCanvas = previewCanvas;
    this.onGesture = onGesture || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onPreviewText = onPreviewText || (() => {});

    this.characterId = 'gojo';
    this.status = 'off';
    this.running = false;
    this.landmarker = null;
    this.stream = null;
    this.rafId = 0;
    this._lastDetect = 0;
    this._lastVideoTime = -1;

    // 디바운스 상태
    this.lastKey = null;
    this.sameCount = 0;
    this.firedKey = null;
    this.otherCount = 0;
    this.requiredFrames = 5;
    this.lastGestureLabel = '';
    this._lastStatusEmit = 0;
  }

  setCharacter(id) { this.characterId = id; this._resetDebounce(); }

  _resetDebounce() {
    this.lastKey = null; this.sameCount = 0; this.firedKey = null; this.otherCount = 0;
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
    // HTTPS/localhost가 아니면 getUserMedia 불가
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
        // GPU delegate 실패 시 CPU로 재시도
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
    this._resetDebounce();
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
        // 새 프레임이 없으면 이전 결과로 스켈레톤만 유지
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
    const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 1.333;
    const infos = landmarkLists.map((lm) => classifyHand(lm, aspect));

    // 손가락 표시용 2D 좌표(미러)
    this._lastLandmarks = landmarkLists;
    this._drawPreview(landmarkLists);

    this._processGesture(infos, landmarkLists);
  }

  _processGesture(infos, landmarkLists) {
    const key = recognizeGesture(infos, this.characterId);

    if (key === this.lastKey) this.sameCount++;
    else { this.lastKey = key; this.sameCount = 1; }

    if (key && key !== this.firedKey) this.otherCount++;
    else this.otherCount = 0;

    if (key && !this.firedKey && this.sameCount >= this.requiredFrames) {
      const tech = techniqueForGesture(this.characterId, key);
      if (tech) {
        this.firedKey = key;
        this.lastGestureLabel = GESTURE_LIBRARY[key] ? GESTURE_LIBRARY[key].short : key;
        this.onGesture(tech.id);
      }
    }
    // 포즈를 풀거나 다른 포즈로 바꾸면 재무장
    if (this.firedKey && key !== this.firedKey && this.otherCount >= 2) {
      this.firedKey = null;
      this.sameCount = 0;
    }

    // 프리뷰 텍스트
    let text = '';
    if (!infos.length) text = '손을 카메라에 보여주세요';
    else if (key && GESTURE_LIBRARY[key]) {
      const tech = techniqueForGesture(this.characterId, key);
      text = `${GESTURE_LIBRARY[key].short} → ${tech ? tech.name : ''}`;
    } else {
      const names = { open: '손바닥', fist: '주먹', v: 'V', knife: '손날', point: '검지', other: '…' };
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
    // 좌우 반전(거울) 미리보기
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.clearRect(0, 0, W, H);
    try {
      ctx.drawImage(this.video, 0, 0, W, H);
    } catch (e) { /* noop */ }
    ctx.restore();
    // 어둡게
    ctx.fillStyle = 'rgba(4,8,16,0.28)';
    ctx.fillRect(0, 0, W, H);

    if (landmarks && landmarks.length) {
      for (const lm of landmarks) {
        // 미러 좌표로 변환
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
