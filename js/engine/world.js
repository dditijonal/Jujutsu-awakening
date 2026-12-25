/*
 * JUJUTSU: AWAKENING — 도시 월드 (절차적 현대 도시 + 파괴 가능한 건물 셀 + 충돌)
 * ==============================================================================
 * · 도시 전체가 시드(seed) 기반으로 절차 생성됩니다. 새로고침/도시 리셋 시 같은 도시가 다시 만들어집니다.
 * · 모든 건물은 6m × 4.5m × 6m "셀" 블록을 InstancedMesh로 쌓아 만들고,
 *   파괴 시 해당 인스턴스를 제거(스케일 0)하고 위층 셀을 낙하(붕괴)시킵니다.
 * · 중앙 공원에는 지하 공간(B4)으로 내려가는 계단이 있고, 공원 북쪽 블록에는
 *   안으로 들어갈 수 있는 1층 로비 타워가 있습니다.
 * · 충돌: 공간 해시(spatial hash) + AABB. 플레이어·주령 모두 이 시스템을 씁니다.
 */
import * as THREE from '../vendor/three.js';

/* ------------------------------------------------------------------ */
/*  도시 레이아웃 상수                                                  */
/* ------------------------------------------------------------------ */
export const BLOCK = 36;     // 블록 한 변
export const ROAD = 12;      // 도로 폭
export const STEP = BLOCK + ROAD; // 48 — 블록 중심 간격
export const GRID = 2;       // 블록 인덱스 -2 .. 2 (5 × 5 = 25 블록)
export const CELL_W = 6;
export const CELL_H = 4.5;
export const CELL_D = 6;
export const WORLD_HALF = 160;

export const HOLE = { x0: 7, x1: 11, z0: 2, z1: 12 };                 // 지하 계단 입구 구멍
export const UNDER = { x0: 0, x1: 18, z0: 12, z1: 28, floorY: -4.3, ceilY: -0.2 };
export const LOBBY = { cx: 0, cz: -52, w: 18, d: 18, floors: 12, minX: -9, maxX: 9, minZ: -61, maxZ: -43 };

const HASH_CELL = 8;
const IDENTITY_Q = new THREE.Quaternion();
const _m4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _eul = new THREE.Euler();

/* ------------------------------------------------------------------ */
/*  유틸                                                                */
/* ------------------------------------------------------------------ */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function noisePixels(ctx, w, h, amount = 18, alpha = 0.5) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * amount * 2;
    d[i] = clamp(d[i] + n, 0, 255);
    d[i + 1] = clamp(d[i + 1] + n, 0, 255);
    d[i + 2] = clamp(d[i + 2] + n, 0, 255);
  }
  ctx.putImageData(img, 0, 0);
  if (alpha > 0) {
    ctx.save();
    ctx.globalAlpha = alpha;
    for (let i = 0; i < 260; i++) {
      const x = Math.random() * w, y = Math.random() * h;
      const s = 1 + Math.random() * 3;
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.18)';
      ctx.fillRect(x, y, s, s);
    }
    ctx.restore();
  }
}

/* ------------------------------------------------------------------ */
/*  절차적 텍스처 (캔버스)                                              */
/* ------------------------------------------------------------------ */
function createAsphaltCanvas() {
  const S = 512;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3a3d43';
  ctx.fillRect(0, 0, S, S);
  noisePixels(ctx, S, S, 14, 0.4);
  // 아스팔트 골재 점
  for (let i = 0; i < 1800; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(120,124,130,0.35)' : 'rgba(20,22,26,0.4)';
    ctx.fillRect(Math.random() * S, Math.random() * S, 1.4, 1.4);
  }
  // 보수 패치
  ctx.fillStyle = 'rgba(28,30,34,0.45)';
  ctx.fillRect(60, 300, 180, 120);
  ctx.fillRect(330, 80, 140, 90);
  // 균열
  ctx.strokeStyle = 'rgba(14,15,18,0.7)';
  for (let i = 0; i < 7; i++) {
    ctx.lineWidth = 1 + Math.random() * 1.4;
    ctx.beginPath();
    let x = Math.random() * S, y = Math.random() * S;
    ctx.moveTo(x, y);
    for (let k = 0; k < 8; k++) {
      x += (Math.random() - 0.5) * 60;
      y += (Math.random() - 0.5) * 60;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return c;
}

function createGrassCanvas() {
  const S = 512;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3f7a35';
  ctx.fillRect(0, 0, S, S);
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 34;
    d[i] = clamp(d[i] + n * 0.7, 0, 255);
    d[i + 1] = clamp(d[i + 1] + n, 0, 255);
    d[i + 2] = clamp(d[i + 2] + n * 0.5, 0, 255);
  }
  ctx.putImageData(img, 0, 0);
  for (let i = 0; i < 2600; i++) {
    const x = Math.random() * S, y = Math.random() * S;
    ctx.strokeStyle = Math.random() > 0.5 ? 'rgba(110,170,80,0.45)' : 'rgba(30,70,26,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (Math.random() - 0.5) * 4, y - 3 - Math.random() * 4);
    ctx.stroke();
  }
  // 흙 얼룩
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = 'rgba(86,64,40,0.12)';
    ctx.beginPath();
    ctx.ellipse(Math.random() * S, Math.random() * S, 20 + Math.random() * 40, 12 + Math.random() * 24, Math.random() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function createPavementCanvas() {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#a7abb0';
  ctx.fillRect(0, 0, S, S);
  noisePixels(ctx, S, S, 9, 0.25);
  // 2×2 보도 타일 (한 타일 = 1.5m)
  ctx.strokeStyle = 'rgba(60,64,70,0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 0, S, S);
  ctx.beginPath();
  ctx.moveTo(S / 2, 0); ctx.lineTo(S / 2, S);
  ctx.moveTo(0, S / 2); ctx.lineTo(S, S / 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(5, 5, S / 2 - 10, S / 2 - 10);
  ctx.strokeRect(S / 2 + 5, 5, S / 2 - 10, S / 2 - 10);
  ctx.strokeRect(5, S / 2 + 5, S / 2 - 10, S / 2 - 10);
  ctx.strokeRect(S / 2 + 5, S / 2 + 5, S / 2 - 10, S / 2 - 10);
  return c;
}

function createMarbleCanvas() {
  const S = 512;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#232830';
  ctx.fillRect(0, 0, S, S);
  // 대리석 결
  for (let i = 0; i < 26; i++) {
    ctx.strokeStyle = `rgba(${170 + Math.random() * 60},${180 + Math.random() * 60},${200 + Math.random() * 50},${0.05 + Math.random() * 0.12})`;
    ctx.lineWidth = 1 + Math.random() * 3;
    ctx.beginPath();
    let x = Math.random() * S, y = Math.random() * S;
    ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      x += (Math.random() - 0.5) * 120;
      y += (Math.random() - 0.5) * 120;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(10,12,16,0.8)';
  ctx.lineWidth = 4;
  for (let i = 0; i <= 4; i++) {
    ctx.beginPath(); ctx.moveTo(i * S / 4, 0); ctx.lineTo(i * S / 4, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * S / 4); ctx.lineTo(S, i * S / 4); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    ctx.beginPath(); ctx.moveTo(i * S / 4 + 3, 0); ctx.lineTo(i * S / 4 + 3, S); ctx.stroke();
  }
  return c;
}

function createUndergroundTileCanvas() {
  const S = 512;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3b4a52';
  ctx.fillRect(0, 0, S, S);
  noisePixels(ctx, S, S, 10, 0.3);
  ctx.strokeStyle = 'rgba(12,18,22,0.75)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 6; i++) {
    ctx.beginPath(); ctx.moveTo(i * S / 6, 0); ctx.lineTo(i * S / 6, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * S / 6); ctx.lineTo(S, i * S / 6); ctx.stroke();
  }
  // 물얼룩
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = 'rgba(20,30,34,0.18)';
    ctx.beginPath();
    ctx.ellipse(Math.random() * S, Math.random() * S, 20 + Math.random() * 50, 10 + Math.random() * 30, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

/** 건물 파사드 아틀라스 (512×512)
 *  - 상단 y 0..396 : 파사드 (v 0.23..1)
 *  - 하단 왼쪽    : 지붕 (u 0..0.5, v 0..0.23)
 *  - 하단 오른쪽  : 바닥면 (u 0.5..1, v 0..0.23)
 */
function createFacadeAtlas(style) {
  const S = 512;
  const FH = 396;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');

  const palettes = {
    glass:       { wall: '#1c3a56', panel: ['#6fa3cc', '#274d72', '#3c6c96'], frame: '#0e1a27', metal: '#7d8a99' },
    concrete:    { wall: '#9a9c9e', panel: ['#203247', '#2b3f56'], frame: '#5e6266', metal: '#c0c2c4' },
    brick:       { wall: '#8c4a37', panel: ['#1c2a3a', '#2c3c4e'], frame: '#d8cdbd', metal: '#e2d8c8' },
    residential: { wall: '#d4c4a4', panel: ['#27384a', '#35506a'], frame: '#6a5a48', metal: '#f0e8d6' }
  };
  const p = palettes[style] || palettes.concrete;

  // 기본 벽
  ctx.fillStyle = p.wall;
  ctx.fillRect(0, 0, S, FH);

  if (style === 'brick') {
    // 벽돌 줄눈
    for (let y = 0; y < FH; y += 16) {
      ctx.fillStyle = 'rgba(50,25,18,0.35)';
      ctx.fillRect(0, y, S, 2);
      const off = (y / 16) % 2 ? 0 : 22;
      for (let x = off; x < S; x += 44) {
        ctx.fillRect(x, y, 2, 16);
      }
    }
    for (let i = 0; i < 700; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(160,90,70,0.25)' : 'rgba(80,40,30,0.3)';
      ctx.fillRect(Math.floor(Math.random() * 12) * 44 - 20, Math.floor(Math.random() * 25) * 16, 40, 13);
    }
  } else if (style === 'concrete') {
    noisePixels(ctx, S, FH, 8, 0.15);
    // 콘크리트 패널 이음
    ctx.strokeStyle = 'rgba(40,42,46,0.5)';
    ctx.lineWidth = 2;
    for (let y = 0; y < FH; y += 99) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(S, y); ctx.stroke();
    }
    // 비에 젖은 자국
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = 'rgba(50,54,60,0.18)';
      ctx.fillRect(Math.random() * S, Math.random() * 60, 10 + Math.random() * 20, 150 + Math.random() * 200);
    }
  } else if (style === 'residential') {
    noisePixels(ctx, S, FH, 6, 0.12);
    // 층 구분 띠
    ctx.fillStyle = 'rgba(150,128,98,0.45)';
    ctx.fillRect(0, 0, S, 10);
    ctx.fillRect(0, FH - 14, S, 14);
  }

  // 창문 2개 (한 셀 = 6m 폭 → 창 2짝)
  const winY = 62, winH = 214;
  const wins = [36, 276];
  const winW = 200;
  for (const wx of wins) {
    // 창틀
    ctx.fillStyle = p.frame;
    ctx.fillRect(wx - 10, winY - 10, winW + 20, winH + 20);
    if (style === 'glass') {
      // 커튼월: 통유리
      const g = ctx.createLinearGradient(0, winY, 0, winY + winH);
      g.addColorStop(0, '#a9d0ea');
      g.addColorStop(0.35, '#4c7fa8');
      g.addColorStop(0.7, '#1e3d5c');
      g.addColorStop(1, '#15304a');
      ctx.fillStyle = g;
      ctx.fillRect(wx, winY, winW, winH);
      // 반사 광택
      ctx.save();
      ctx.beginPath(); ctx.rect(wx, winY, winW, winH); ctx.clip();
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.beginPath();
      ctx.moveTo(wx + 30, winY + winH); ctx.lineTo(wx + 120, winY); ctx.lineTo(wx + 160, winY); ctx.lineTo(wx + 70, winY + winH);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(wx + 100, winY + winH); ctx.lineTo(wx + 190, winY); ctx.lineTo(wx + 200, winY); ctx.lineTo(wx + 110, winY + winH);
      ctx.fill();
      ctx.restore();
      // 가로 커튼월 바
      ctx.fillStyle = 'rgba(14,26,39,0.85)';
      ctx.fillRect(wx, winY + winH * 0.52, winW, 8);
    } else {
      const g = ctx.createLinearGradient(0, winY, 0, winY + winH);
      g.addColorStop(0, p.panel[1]);
      g.addColorStop(0.5, p.panel[0]);
      g.addColorStop(1, '#101c2a');
      ctx.fillStyle = g;
      ctx.fillRect(wx, winY, winW, winH);
      // 창 살
      ctx.fillStyle = p.frame;
      ctx.fillRect(wx + winW / 2 - 4, winY, 8, winH);
      ctx.fillRect(wx, winY + winH * 0.5 - 3, winW, 6);
      // 반사
      ctx.fillStyle = 'rgba(180,215,240,0.15)';
      ctx.beginPath();
      ctx.moveTo(wx + 20, winY + winH); ctx.lineTo(wx + 100, winY); ctx.lineTo(wx + 130, winY); ctx.lineTo(wx + 50, winY + winH);
      ctx.fill();
      // 창턱
      ctx.fillStyle = p.metal;
      ctx.fillRect(wx - 16, winY + winH + 10, winW + 32, 10);
    }
  }

  // 유리 커튼월은 바닥 스팬드럴 밴드
  if (style === 'glass') {
    ctx.fillStyle = '#0c1723';
    ctx.fillRect(0, FH - 34, S, 34);
    ctx.fillStyle = 'rgba(120,170,210,0.18)';
    ctx.fillRect(0, FH - 34, S, 4);
    // 수직 멀리언
    ctx.fillStyle = '#0c1723';
    ctx.fillRect(0, 0, 10, FH);
    ctx.fillRect(S / 2 - 5, 0, 10, FH);
    ctx.fillRect(S - 10, 0, 10, FH);
  }
  // 상단 띠
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(0, 0, S, 12);

  // ---- 하단: 지붕 / 바닥면 ----
  ctx.fillStyle = '#4a4d52';
  ctx.fillRect(0, FH, S, S - FH);
  ctx.fillStyle = '#6d7076';
  ctx.fillRect(0, FH, S / 2, S - FH);
  noisePixels(ctx, S / 2, S - FH, 12, 0);
  // 지붕 가장자리/환기구
  ctx.fillStyle = 'rgba(30,32,36,0.8)';
  ctx.fillRect(0, FH, S / 2, 6);
  ctx.fillRect(30, FH + 40, 60, 36);
  ctx.fillRect(150, FH + 24, 34, 52);
  ctx.fillStyle = '#26292d';
  ctx.fillRect(S / 2, FH, S / 2, S - FH);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(S / 2, FH, S / 2, 6);

  // 파사드 영역만 살짝 노이즈
  return c;
}

function createSignCanvas(text, { w = 512, h = 128, bg = '#0e1420', fg = '#7fe3ff', border = '#3ab6ff', sub = '' } = {}) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, w - 10, h - 10);
  }
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${sub ? Math.round(h * 0.46) : Math.round(h * 0.56)}px -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
  ctx.fillText(text, w / 2, sub ? h * 0.4 : h * 0.52);
  if (sub) {
    ctx.font = `600 ${Math.round(h * 0.22)}px -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillText(sub, w / 2, h * 0.78);
  }
  return c;
}

/* ------------------------------------------------------------------ */
/*  World 클래스                                                        */
/* ------------------------------------------------------------------ */
export class World {
  constructor(scene, rendererEngine) {
    this.scene = scene;
    this.rendererEngine = rendererEngine;
    this.aniso = Math.min(8, rendererEngine.renderer.capabilities.getMaxAnisotropy());

    this.tex = this._createTextures();

    this.group = null;
    this.cells = [];
    this.buildings = [];
    this.cellsByStyle = { glass: [], concrete: [], brick: [], residential: [] };
    this.styleMeshes = {};
    this.props = [];
    this.staticColliders = [];
    this.stairs = [];
    this.lights = [];

    this.hash = new Map();
    this._qid = 0;
    this._falling = [];
    this._fallDirty = false;

    this.onCellCollapsed = null; // (cell) => void  — 완전히 무너져 파편이 될 때 호출
    this.onCollapseRumble = null; // () => void

    this.spawnPoint = new THREE.Vector3(0, 0, 8);
    this.spawnYaw = 0;

    this.cellGeometry = this._makeCellGeometry();

    this.build();
  }

  /* ------------------------- 텍스처 생성 ------------------------- */
  _createTextures() {
    const mk = (canvas, rx = 1, ry = 1) => {
      const t = new THREE.CanvasTexture(canvas);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = this.aniso;
      t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      return t;
    };
    const tex = {
      asphalt: mk(createAsphaltCanvas(), 1 / 9, 1 / 9),
      grass: mk(createGrassCanvas(), 1 / 4.5, 1 / 4.5),
      pavement: mk(createPavementCanvas(), 12, 12),
      parkPath: mk(createPavementCanvas(), 1 / 1.6, 1 / 1.6),
      marble: mk(createMarbleCanvas(), 1, 1),
      underTile: mk(createUndergroundTileCanvas(), 1 / 2.4, 1 / 2.4),
      facade: {},
      signB4: mk(createSignCanvas('B4 지하 대피소', { bg: '#0a1420', fg: '#8fe9ff', border: '#2f9fd8', sub: 'UNDERGROUND SHELTER' }), 1, 1),
      signStairs: mk(createSignCanvas('B4 ↓', { w: 256, h: 128, bg: '#0a1420', fg: '#8fe9ff', border: '#2f9fd8' }), 1, 1),
      signLobby: mk(createSignCanvas('LOBBY', { w: 512, h: 128, bg: '#141a24', fg: '#ffe7b8', border: '#c9a25c', sub: 'Jujutsu Tower' }), 1, 1),
      signElevator: mk(createSignCanvas('ELEVATOR', { w: 256, h: 64, bg: '#1a1f27', fg: '#d8d2c2', border: null }), 1, 1)
    };
    for (const s of ['glass', 'concrete', 'brick', 'residential']) {
      tex.facade[s] = mk(createFacadeAtlas(s), 1, 1);
    }
    return tex;
  }

  _makeCellGeometry() {
    const g = new THREE.BoxGeometry(1, 1, 1);
    const uv = g.attributes.uv;
    // BoxGeometry 면 순서: +x, -x, +y, -y, +z, -z  (각 면 4정점)
    const regions = [
      [0, 1, 0.23, 1],   // +x 파사드
      [0, 1, 0.23, 1],   // -x 파사드
      [0, 0.5, 0, 0.23], // +y 지붕
      [0.5, 1, 0, 0.23], // -y 바닥
      [0, 1, 0.23, 1],   // +z 파사드
      [0, 1, 0.23, 1]    // -z 파사드
    ];
    for (let f = 0; f < 6; f++) {
      const [u0, u1, v0, v1] = regions[f];
      for (let k = 0; k < 4; k++) {
        const i = f * 4 + k;
        const u = uv.getX(i), v = uv.getY(i);
        uv.setXY(i, u0 + u * (u1 - u0), v0 + v * (v1 - v0));
      }
    }
    uv.needsUpdate = true;
    return g;
  }

  /* ------------------------- 머티리얼 ------------------------- */
  _buildMaterials() {
    const M = THREE.MeshStandardMaterial;
    const cellMat = (style, opts) => new M({
      map: this.tex.facade[style],
      roughness: opts.rough,
      metalness: opts.metal
    });
    this.mats = {
      cells: {
        glass: cellMat('glass', { rough: 0.28, metal: 0.45 }),
        concrete: cellMat('concrete', { rough: 0.88, metal: 0.04 }),
        brick: cellMat('brick', { rough: 0.92, metal: 0.02 }),
        residential: cellMat('residential', { rough: 0.85, metal: 0.03 })
      },
      ground: new M({ map: this.tex.asphalt, roughness: 0.95, metalness: 0.02 }),
      grass: new M({ map: this.tex.grass, roughness: 1.0, metalness: 0.0 }),
      pavement: new M({ map: this.tex.pavement, roughness: 0.9, metalness: 0.02 }),
      parkPath: new M({ map: this.tex.parkPath, roughness: 0.9, metalness: 0.02 }),
      roadLine: new M({ color: 0xe9ebee, roughness: 0.8, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
      roadYellow: new M({ color: 0xd9b23a, roughness: 0.8, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
      sidewalk: null,
      lobbyWall: new M({ color: 0xb9b4a8, roughness: 0.7, metalness: 0.05 }),
      lobbyTrim: new M({ color: 0x3b3f47, roughness: 0.4, metalness: 0.6 }),
      marble: new M({ map: this.tex.marble, roughness: 0.25, metalness: 0.35 }),
      metal: new M({ color: 0x8a9099, roughness: 0.35, metalness: 0.8 }),
      darkMetal: new M({ color: 0x2a2e35, roughness: 0.5, metalness: 0.7 }),
      concrete: new M({ color: 0x8d9095, roughness: 0.92, metalness: 0.02 }),
      underWall: new M({ color: 0x39444b, roughness: 0.85, metalness: 0.05 }),
      underFloor: new M({ map: this.tex.underTile, roughness: 0.6, metalness: 0.1 }),
      emissiveWarm: new M({ color: 0xfff3d6, emissive: 0xffe2a8, emissiveIntensity: 1.8, roughness: 0.5 }),
      emissiveCool: new M({ color: 0xd9f4ff, emissive: 0x9fe0ff, emissiveIntensity: 1.8, roughness: 0.5 }),
      lampPole: new M({ color: 0x30343a, roughness: 0.6, metalness: 0.6 }),
      lampHead: new M({ color: 0xfff6dc, emissive: 0xffe9b0, emissiveIntensity: 1.2, roughness: 0.4 }),
      trunk: new M({ color: 0x5a4430, roughness: 0.95, metalness: 0 }),
      leaf: new M({ color: 0xffffff, roughness: 0.9, metalness: 0 }),
      bench: new M({ color: 0x6b4a2f, roughness: 0.8, metalness: 0.05 }),
      carBody: new M({ color: 0xffffff, roughness: 0.35, metalness: 0.55 }),
      carGlass: new M({ color: 0x121a24, roughness: 0.15, metalness: 0.7 }),
      wheel: new M({ color: 0x16181c, roughness: 0.9, metalness: 0.1 }),
      signLobby: new M({ map: this.tex.signLobby, emissive: 0xffffff, emissiveMap: this.tex.signLobby, emissiveIntensity: 0.65, roughness: 0.6 }),
      signB4: new M({ map: this.tex.signB4, emissive: 0xffffff, emissiveMap: this.tex.signB4, emissiveIntensity: 0.7, roughness: 0.6 }),
      signStairs: new M({ map: this.tex.signStairs, emissive: 0xffffff, emissiveMap: this.tex.signStairs, emissiveIntensity: 0.7, roughness: 0.6 }),
      signElevator: new M({ map: this.tex.signElevator, roughness: 0.6 })
    };
    this.mats.sidewalk = new M({ map: this.tex.pavement, roughness: 0.9, metalness: 0.02 });
  }

  /* ================================================================ */
  /*  도시 건설                                                        */
  /* ================================================================ */
  build() {
    if (this.group) this._teardown();
    this.cells = [];
    this.buildings = [];
    this.cellsByStyle = { glass: [], concrete: [], brick: [], residential: [] };
    this.styleMeshes = {};
    this.props = [];
    this.staticColliders = [];
    this.stairs = [];
    this.lights = [];
    this.hash = new Map();
    this._falling = [];
    this._qid = 0;

    this._buildMaterials();
    this.group = new THREE.Group();
    this.group.name = 'city';
    this.scene.add(this.group);

    this._generateBuildings();
    this._buildGround();
    this._buildSidewalks();
    this._buildRoadMarkings();
    this._buildCellMeshes();
    this._buildLobby();
    this._buildUnderground();
    this._buildLamps();
    this._buildTreesAndBenches();
    this._buildCars();
    this._registerStaticColliders();
  }

  _teardown() {
    const g = this.group;
    if (!g) return;
    g.traverse((o) => {
      if (o.isMesh || o.isInstancedMesh) {
        if (o.geometry && o.geometry !== this.cellGeometry) {
          try { o.geometry.dispose(); } catch (e) { /* noop */ }
        }
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) { if (m && m.dispose) { try { m.dispose(); } catch (e) { /* noop */ } } }
      }
    });
    this.scene.remove(g);
    this.group = null;
  }

  /* ------------------------- 건물 생성 ------------------------- */
  _generateBuildings() {
    const rng = mulberry32(20260929);
    let bid = 0;

    for (let bi = -GRID; bi <= GRID; bi++) {
      for (let bj = -GRID; bj <= GRID; bj++) {
        if (bi === 0 && bj === 0) continue;        // 중앙 공원
        if (bi === 0 && bj === -1) {
          // 로비 타워 블록 (1층 로비는 _buildLobby에서 별도 생성)
          this._addBuilding({
            id: bid++, cx: LOBBY.cx, cz: LOBBY.cz, w: LOBBY.w, d: LOBBY.d,
            floors: LOBBY.floors, style: 'glass', startFloor: 1, ring: 1, isLobby: true
          });
          continue;
        }
        const ring = Math.abs(bi) + Math.abs(bj);
        const quads = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
        for (const [qx, qz] of quads) {
          const skipProb = ring === 1 ? 0.04 : 0.22;
          if (rng() < skipProb) continue;
          const w = rng() < 0.42 ? 18 : 12;
          const d = rng() < 0.42 ? 18 : 12;
          const cx = bi * STEP + qx * 9;
          const cz = bj * STEP + qz * 9;
          let floors;
          if (ring === 1) floors = 9 + Math.floor(rng() * 7);       // 9~15층 (36~67.5m)
          else if (ring === 2) floors = 5 + Math.floor(rng() * 5);  // 5~9층
          else floors = 3 + Math.floor(rng() * 5);                  // 3~7층
          let style;
          if (ring === 1) {
            style = rng() < 0.82 ? 'glass' : 'concrete';
          } else {
            const r = rng();
            style = r < 0.38 ? 'concrete' : r < 0.64 ? 'brick' : r < 0.90 ? 'residential' : 'glass';
          }
          this._addBuilding({ id: bid++, cx, cz, w, d, floors, style, startFloor: 0, ring, isLobby: false });
        }
      }
    }
  }

  _addBuilding(def) {
    const b = { ...def, cells: [], columns: new Map(), destroyedCount: 0 };
    const cols = Math.round(def.w / CELL_W);
    const rows = Math.round(def.d / CELL_D);
    const x0 = def.cx - def.w / 2;
    const z0 = def.cz - def.d / 2;
    for (let k = def.startFloor; k < def.floors; k++) {
      for (let i = 0; i < cols; i++) {
        for (let j = 0; j < rows; j++) {
          const x = x0 + (i + 0.5) * CELL_W;
          const y = (k + 0.5) * CELL_H;
          const z = z0 + (j + 0.5) * CELL_D;
          const cell = {
            id: this.cells.length,
            style: def.style,
            x, y, z,
            hx: CELL_W / 2, hy: CELL_H / 2, hz: CELL_D / 2,
            minY: y - CELL_H / 2, maxY: y + CELL_H / 2,
            alive: true,
            building: b,
            col: i, row: j, floor: k,
            inst: -1,
            mesh: null,
            fall: null,
            _q: 0,
            buckets: []
          };
          this.cells.push(cell);
          this.cellsByStyle[def.style].push(cell);
          b.cells.push(cell);
          const key = `${i}:${j}`;
          if (!b.columns.has(key)) b.columns.set(key, []);
          b.columns.get(key).push(cell);
        }
      }
    }
    this.buildings.push(b);
  }

  /* ------------------------- 땅 / 공원 ------------------------- */
  _shapeRect(half, hole) {
    const shape = new THREE.Shape();
    // ShapeGeometry는 XY 평면 → rotateX(-90°) 하면 (x, y) → (x, 0, -y)
    shape.moveTo(-half, -half);
    shape.lineTo(half, -half);
    shape.lineTo(half, half);
    shape.lineTo(-half, half);
    shape.lineTo(-half, -half);
    if (hole) {
      // world (x,z) → shape (x, -z)
      const h = new THREE.Path();
      h.moveTo(hole.x0, -hole.z1);
      h.lineTo(hole.x0, -hole.z0);
      h.lineTo(hole.x1, -hole.z0);
      h.lineTo(hole.x1, -hole.z1);
      h.lineTo(hole.x0, -hole.z1);
      shape.holes.push(h);
    }
    return shape;
  }

  _buildGround() {
    // 도시 전체 아스팔트 (계단 구멍 포함)
    const groundGeo = new THREE.ShapeGeometry(this._shapeRect(240, HOLE), 1);
    groundGeo.rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(groundGeo, this.mats.ground);
    ground.position.y = 0;
    ground.receiveShadow = true;
    this.group.add(ground);

    // 공원 잔디 (같은 구멍)
    const grassGeo = new THREE.ShapeGeometry(this._shapeRect(16.5, HOLE), 1);
    grassGeo.rotateX(-Math.PI / 2);
    const grass = new THREE.Mesh(grassGeo, this.mats.grass);
    grass.position.y = 0.09;
    grass.receiveShadow = true;
    this.group.add(grass);

    // 십자 공원 산책로
    const pathMat = this.mats.parkPath;
    const mkPath = (w, d, x, z) => {
      const g = new THREE.PlaneGeometry(w, d);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, pathMat);
      m.position.set(x, 0.13, z);
      m.receiveShadow = true;
      this.group.add(m);
    };
    // 북쪽/남쪽 길은 계단 구멍을 피해 배치
    mkPath(3.2, 16, 0, 10.2);    // z 2.2..18
    mkPath(3.2, 16, 0, -8);      // z -16..0
    mkPath(3.2, 3.2, 0, 0.1);
    mkPath(16, 3.2, -8.2, 0);    // x -16.2..-0.2
    mkPath(4.2, 3.2, 13.9, 0);   // x 11.8..16

    // 중앙 원형 광장
    const discGeo = new THREE.CircleGeometry(5.4, 48);
    discGeo.rotateX(-Math.PI / 2);
    const disc = new THREE.Mesh(discGeo, this.mats.parkPath);
    disc.position.y = 0.16;
    disc.receiveShadow = true;
    this.group.add(disc);
    // 광장 테두리 링
    const ringGeo = new THREE.RingGeometry(5.4, 5.7, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, this.mats.concrete);
    ring.position.y = 0.17;
    this.group.add(ring);
  }

  _buildSidewalks() {
    const g = new THREE.PlaneGeometry(BLOCK, BLOCK);
    g.rotateX(-Math.PI / 2);
    const count = 25;
    const mesh = new THREE.InstancedMesh(g, this.mats.sidewalk, count);
    mesh.receiveShadow = true;
    let idx = 0;
    for (let bi = -GRID; bi <= GRID; bi++) {
      for (let bj = -GRID; bj <= GRID; bj++) {
        if (bi === 0 && bj === 0) continue; // 공원은 잔디
        _pos.set(bi * STEP, 0.10, bj * STEP);
        _scl.set(1, 1, 1);
        _m4.compose(_pos, IDENTITY_Q, _scl);
        mesh.setMatrixAt(idx++, _m4);
      }
    }
    mesh.count = idx;
    mesh.instanceMatrix.needsUpdate = true;
    this.group.add(mesh);
  }

  _buildRoadMarkings() {
    const roadCenters = [];
    for (let i = -3; i <= 2; i++) roadCenters.push(i * STEP + STEP / 2); // -120..120

    // ---- 점선 중앙선 ----
    const dashGeo = new THREE.PlaneGeometry(0.28, 3.2);
    dashGeo.rotateX(-Math.PI / 2);
    const dashes = [];
    for (const c of roadCenters) {
      for (let t = -124; t <= 124; t += 7.5) {
        // 교차로(다른 도로) 구간 제외
        let nearCross = false;
        for (const c2 of roadCenters) {
          if (Math.abs(t - c2) < 9.5) { nearCross = true; break; }
        }
        if (nearCross) continue;
        dashes.push([c, t, false]);  // 세로 도로: (x=c, z=t) → 회전 0 (plane height along z)
        dashes.push([t, c, true]);   // 가로 도로: (x=t, z=c) → 회전 90°
      }
    }
    const dashMesh = new THREE.InstancedMesh(dashGeo, this.mats.roadLine, dashes.length);
    dashes.forEach(([x, z, rot], i) => {
      if (rot) _q.setFromEuler(_eul.set(0, Math.PI / 2, 0)); else _q.identity();
      _pos.set(x, 0.05, z);
      _scl.set(1, 1, 1);
      _m4.compose(_pos, _q, _scl);
      dashMesh.setMatrixAt(i, _m4);
    });
    dashMesh.instanceMatrix.needsUpdate = true;
    dashMesh.frustumCulled = false;
    this.group.add(dashMesh);

    // ---- 횡단보도 (교차로 4방향) ----
    const stripes = [];
    for (const cx of roadCenters) {
      for (const cz of roadCenters) {
        // 교차로 중심 (cx, cz), 반폭 6m. 4방향 횡단보도
        // 남/북 (z = cz ± 8.2), 차선 폭 12m → x 범위 cx-5..cx+5
        for (let k = -5; k <= 5; k++) {
          stripes.push([cx + k * 1.0, cz + 8.4, 0]);
          stripes.push([cx + k * 1.0, cz - 8.4, 0]);
        }
        // 동/서 (x = cx ± 8.4), z 범위 cz-5..cz+5
        for (let k = -5; k <= 5; k++) {
          stripes.push([cx + 8.4, cz + k * 1.0, Math.PI / 2]);
          stripes.push([cx - 8.4, cz + k * 1.0, Math.PI / 2]);
        }
      }
    }
    const zebraGeo = new THREE.PlaneGeometry(0.62, 3.6);
    zebraGeo.rotateX(-Math.PI / 2);
    const zebra = new THREE.InstancedMesh(zebraGeo, this.mats.roadLine, stripes.length);
    stripes.forEach(([x, z, rot], i) => {
      _q.setFromEuler(_eul.set(0, rot, 0));
      _pos.set(x, 0.05, z);
      _scl.set(1, 1, 1);
      _m4.compose(_pos, _q, _scl);
      zebra.setMatrixAt(i, _m4);
    });
    zebra.instanceMatrix.needsUpdate = true;
    zebra.frustumCulled = false;
    this.group.add(zebra);
  }

  /* ------------------------- 건물 셀 InstancedMesh ------------------------- */
  _buildCellMeshes() {
    const styles = ['glass', 'concrete', 'brick', 'residential'];
    for (const style of styles) {
      const list = this.cellsByStyle[style];
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(this.cellGeometry, this.mats.cells[style], list.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.name = 'cells-' + style;
      list.forEach((cell, i) => {
        cell.inst = i;
        cell.mesh = mesh;
        _pos.set(cell.x, cell.y, cell.z);
        _scl.set(CELL_W, CELL_H, CELL_D);
        _m4.compose(_pos, IDENTITY_Q, _scl);
        mesh.setMatrixAt(i, _m4);
      });
      mesh.instanceMatrix.needsUpdate = true;
      this.styleMeshes[style] = mesh;
      this.group.add(mesh);
    }
  }

  /* ------------------------- 로비 타워 1층 ------------------------- */
  _addBoxMesh(w, h, d, x, y, z, mat, opts = {}) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = opts.cast !== false;
    mesh.receiveShadow = opts.receive !== false;
    (opts.parent || this.group).add(mesh);
    if (opts.collider !== false) {
      this._addStaticBox(x - w / 2, y - h / 2, z - d / 2, x + w / 2, y + h / 2, z + d / 2, opts.tag || 'struct');
    }
    return mesh;
  }

  _buildLobby() {
    const L = LOBBY;
    const H = CELL_H; // 4.5
    const T = 0.36;
    const M = this.mats;

    // ---- 바닥 (대리석) ----
    const floorGeo = new THREE.PlaneGeometry(L.w - 0.5, L.d - 0.5);
    floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(floorGeo, M.marble);
    floor.position.set(L.cx, 0.04, L.cz);
    floor.receiveShadow = true;
    this.group.add(floor);

    // ---- 외벽 ----
    // 앞면 (z = maxZ, 공원 쪽) — 가운데 폭 4m 출입구
    const doorW = 4, doorH = 3.2;
    const frontZ = L.maxZ;
    // 좌/우 벽면
    this._addBoxMesh((L.w - doorW) / 2, H, T, L.minX + (L.w - doorW) / 4, H / 2, frontZ, M.lobbyWall, { tag: 'lobby' });
    this._addBoxMesh((L.w - doorW) / 2, H, T, L.maxX - (L.w - doorW) / 4, H / 2, frontZ, M.lobbyWall, { tag: 'lobby' });
    // 출입구 상인방
    this._addBoxMesh(doorW, H - doorH, T, L.cx, doorH + (H - doorH) / 2, frontZ, M.lobbyWall, { tag: 'lobby' });
    // 문틀 (금속)
    this._addBoxMesh(0.18, doorH, T + 0.16, L.cx - doorW / 2, doorH / 2, frontZ, M.metal, { collider: false });
    this._addBoxMesh(0.18, doorH, T + 0.16, L.cx + doorW / 2, doorH / 2, frontZ, M.metal, { collider: false });
    this._addBoxMesh(doorW + 0.36, 0.2, T + 0.16, L.cx, doorH, frontZ, M.metal, { collider: false });
    // 유리문 프레임(열린 문 옆 유리 패널 느낌)
    this._addBoxMesh(doorW - 0.5, 0.08, 0.08, L.cx, doorH - 0.1, frontZ, M.metal, { collider: false });

    // 뒷면 / 좌우 측면
    this._addBoxMesh(L.w, H, T, L.cx, H / 2, L.minZ, M.lobbyWall, { tag: 'lobby' });
    this._addBoxMesh(T, H, L.d, L.minX, H / 2, L.cz, M.lobbyWall, { tag: 'lobby' });
    this._addBoxMesh(T, H, L.d, L.maxX, H / 2, L.cz, M.lobbyWall, { tag: 'lobby' });

    // ---- 내부 기둥 4개 ----
    for (const [px, pz] of [[-5.2, -47.5], [5.2, -47.5], [-5.2, -56.5], [5.2, -56.5]]) {
      this._addBoxMesh(0.62, H, 0.62, px, H / 2, pz, M.lobbyTrim, { tag: 'lobby' });
    }

    // ---- 안내 데스크 ----
    this._addBoxMesh(5.4, 1.05, 1.25, 0, 0.525, -57.6, M.lobbyTrim, { tag: 'lobby' });
    this._addBoxMesh(5.8, 0.09, 1.55, 0, 1.09, -57.6, M.marble, { collider: false });
    this._addBoxMesh(1.2, 0.34, 0.06, 0, 1.42, -57.5, M.metal, { collider: false }); // 모니터
    // 데스크 뒤 선반
    this._addBoxMesh(6.5, 2.6, 0.4, 0, 1.3 + 0.04, -60.55, M.darkMetal, { collider: false });

    // ---- 엘리베이터 2기 (뒷벽) ----
    for (const ex of [-3.4, 3.4]) {
      this._addBoxMesh(1.9, 2.7, 0.16, ex, 1.36, -60.72, M.metal, { collider: false });
      this._addBoxMesh(0.04, 2.66, 0.2, ex, 1.36, -60.69, M.darkMetal, { collider: false });
      this._addBoxMesh(0.26, 0.36, 0.08, ex + 1.35, 1.25, -60.68, M.emissiveWarm, { collider: false, cast: false });
    }
    // 엘리베이터 표지
    const elevSign = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.42), M.signElevator);
    elevSign.position.set(0, 3.05, -60.78);
    this.group.add(elevSign);
    // 로비 사인 (앞벽 안쪽 위)
    const lobbySign = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.85), M.signLobby);
    lobbySign.position.set(0, 3.95, -60.8);
    lobbySign.rotation.y = 0;
    this.group.add(lobbySign);
    // 문 위 외부 사인
    const lobbySignOut = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), M.signLobby);
    lobbySignOut.position.set(0, 3.86, frontZ + 0.22);
    this.group.add(lobbySignOut);

    // ---- 벤치 2개 ----
    for (const bx of [-6.4, 6.4]) {
      this._addBoxMesh(3.0, 0.14, 0.72, bx, 0.45, -46.4, M.bench, { tag: 'lobby', cast: false });
      this._addBoxMesh(0.16, 0.4, 0.6, bx - 1.2, 0.2, -46.4, M.darkMetal, { collider: false });
      this._addBoxMesh(0.16, 0.4, 0.6, bx + 1.2, 0.2, -46.4, M.darkMetal, { collider: false });
    }

    // ---- 천장 조명 패널 (4.5m 높이의 위층 셀 바닥 바로 아래) ----
    for (const [lx, lz] of [[-3.2, -48.5], [3.2, -48.5], [-3.2, -55.5], [3.2, -55.5]]) {
      this._addBoxMesh(2.6, 0.06, 1.1, lx, H - 0.05, lz, M.emissiveWarm, { collider: false, cast: false, receive: false });
    }

    // ---- 로비 포인트 라이트 ----
    const q = this.rendererEngine.quality;
    if (q.maxLights >= 1) {
      const pl = new THREE.PointLight(0xffe6bf, 55, 24, 2);
      pl.position.set(0, H - 0.5, -52);
      this.group.add(pl);
      this.lights.push(pl);
    }
  }

  /* ------------------------- 지하 공간 + 계단 ------------------------- */
  _buildUnderground() {
    const U = UNDER;
    const M = this.mats;
    const stepCount = 14;
    const rise = Math.abs(U.floorY) / stepCount; // 0.3071
    const run = (HOLE.z1 - HOLE.z0) / stepCount; // 0.7143
    const sx0 = HOLE.x0, sx1 = HOLE.x1;

    // 계단 (디딤판 두께 0.28)
    for (let k = 0; k < stepCount; k++) {
      const z0 = HOLE.z0 + k * run;
      const z1 = z0 + run;
      const top = -(k + 1) * rise;
      const thick = 0.30;
      const mesh = this._addBoxMesh(sx1 - sx0, thick, run + 0.02, (sx0 + sx1) / 2, top - thick / 2, (z0 + z1) / 2, M.concrete, {
        collider: false, cast: false, receive: false, tag: 'stairs'
      });
      this._addStaticBox(sx0, top - thick, z0, sx1, top, z1, 'stairs');
      this.stairs.push({ top, z0, z1 });
    }
    // 계단 밑 안전 바닥(충돌용)
    this._addStaticBox(sx0, U.floorY - 0.5, HOLE.z0, sx1, U.floorY, HOLE.z1, 'stairs');

    // ---- 계단 난간 벽 (구멍 측면) ----
    const railH = 1.02;
    for (const rx of [sx0 - 0.03, sx1 + 0.03]) {
      // 시각용: 지하 깊이까지 내려가는 어두운 강철 패널 + 위쪽 난간
      const panel = this._addBoxMesh(0.10, 1.1, HOLE.z1 - HOLE.z0 + 0.2, rx, 0.55, (HOLE.z0 + HOLE.z1) / 2, M.darkMetal, {
        collider: false, cast: true, tag: 'rail'
      });
      panel.renderOrder = 1;
      // 지하로 이어지는 측벽 (구멍 안쪽이 보이도록)
      this._addBoxMesh(0.12, Math.abs(U.floorY), HOLE.z1 - HOLE.z0, rx, U.floorY / 2, (HOLE.z0 + HOLE.z1) / 2, M.underWall, {
        collider: false, cast: false, receive: false, tag: 'pitwall'
      });
      // 난간 상단 손잡이
      this._addBoxMesh(0.14, 0.08, HOLE.z1 - HOLE.z0 + 0.3, rx, 1.14, (HOLE.z0 + HOLE.z1) / 2, M.metal, { collider: false });
      // 충돌면: 지하 바닥부터 난간 위까지
      this._addStaticBox(rx - 0.09, U.floorY, HOLE.z0, rx + 0.09, 1.18, HOLE.z1, 'rail');
    }
    // 난간 기둥
    for (const pz of [HOLE.z0 + 0.1, (HOLE.z0 + HOLE.z1) / 2, HOLE.z1 - 0.1]) {
      for (const rx of [sx0 - 0.03, sx1 + 0.03]) {
        this._addBoxMesh(0.2, 1.2, 0.2, rx, 0.6, pz, M.metal, { collider: false });
      }
    }

    // ---- 입구 캐노피 ----
    this._addBoxMesh(0.2, 2.8, 0.2, sx0 - 0.35, 1.4, HOLE.z0 - 0.1, M.darkMetal, { tag: 'canopy' });
    this._addBoxMesh(0.2, 2.8, 0.2, sx1 + 0.35, 1.4, HOLE.z0 - 0.1, M.darkMetal, { tag: 'canopy' });
    this._addBoxMesh(sx1 - sx0 + 1.3, 0.24, 1.5, (sx0 + sx1) / 2, 2.86, HOLE.z0 - 0.35, M.darkMetal, { collider: false });
    const stairsSign = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.1), M.signStairs);
    stairsSign.position.set((sx0 + sx1) / 2, 2.35, HOLE.z0 - 0.42);
    stairsSign.rotation.y = Math.PI;
    this.group.add(stairsSign);
    const stairsSign2 = stairsSign.clone();
    stairsSign2.rotation.y = 0;
    stairsSign2.position.z = HOLE.z0 - 0.28;
    this.group.add(stairsSign2);

    // ---- 지하실 ----
    const rw = U.x1 - U.x0, rd = U.z1 - U.z0;
    const rcx = (U.x0 + U.x1) / 2, rcz = (U.z0 + U.z1) / 2;
    const roomH = Math.abs(U.floorY) - Math.abs(U.ceilY); // 4.1
    const rcy = (U.floorY + U.ceilY) / 2;

    // 바닥
    const floorGeo = new THREE.PlaneGeometry(rw - 0.4, rd - 0.4);
    floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(floorGeo, M.underFloor);
    floor.position.set(rcx, U.floorY + 0.01, rcz);
    this.group.add(floor);
    this._addStaticBox(U.x0, U.floorY - 0.4, U.z0, U.x1, U.floorY, U.z1, 'under');

    // 천장
    this._addBoxMesh(rw + 0.4, 0.22, rd + 0.4, rcx, U.ceilY - 0.11, rcz, M.underWall, { cast: false, receive: false, tag: 'under' });

    // 벽 (북쪽 벽은 계단 입구 폭만큼 비움)
    const T = 0.36;
    const wnY = rcy;
    // 북벽 좌/우
    this._addBoxMesh(sx0 - U.x0, roomH, T, (U.x0 + sx0) / 2, wnY, U.z0, M.underWall, { cast: false, receive: false, tag: 'under' });
    this._addBoxMesh(U.x1 - sx1, roomH, T, (sx1 + U.x1) / 2, wnY, U.z0, M.underWall, { cast: false, receive: false, tag: 'under' });
    // 계단 통로 양옆 벽 (북벽에서 계단 구멍까지)
    this._addBoxMesh(T, roomH, U.z0 - HOLE.z1 + 0.1, sx0 - T / 2, wnY, (HOLE.z1 + U.z0) / 2 + 0.05, M.underWall, { collider: false, cast: false, receive: false });
    // 남벽 / 서벽 / 동벽
    this._addBoxMesh(rw + T, roomH, T, rcx, wnY, U.z1, M.underWall, { cast: false, receive: false, tag: 'under' });
    this._addBoxMesh(T, roomH, rd, U.x0, wnY, rcz, M.underWall, { cast: false, receive: false, tag: 'under' });
    this._addBoxMesh(T, roomH, rd, U.x1, wnY, rcz, M.underWall, { cast: false, receive: false, tag: 'under' });
    // 계단 입구 상인방 (천장 아래)
    this._addBoxMesh(sx1 - sx0, 0.4, T, (sx0 + sx1) / 2, U.ceilY - 0.2, U.z0, M.underWall, { collider: false, cast: false, receive: false });

    // 기둥 3개
    for (const [px, pz] of [[5, 18.5], [13, 18.5], [9, 24]]) {
      this._addBoxMesh(0.7, roomH, 0.7, px, rcy, pz, M.darkMetal, { cast: false, receive: false, tag: 'under' });
    }

    // 천장 조명 스트립
    for (const [lx, lz] of [[5, 18.5], [13, 18.5], [5, 24.5], [13, 24.5]]) {
      this._addBoxMesh(3.2, 0.07, 0.46, lx, U.ceilY - 0.26, lz, M.emissiveCool, { collider: false, cast: false, receive: false });
    }

    // 사인 (남벽 안쪽)
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 1.3), M.signB4);
    sign.position.set(rcx, U.floorY + 2.5, U.z1 - 0.22);
    sign.rotation.y = Math.PI;
    this.group.add(sign);

    // 비상용 상자 2개 (통과 가능한 장식)
    this._addBoxMesh(1.1, 1.0, 1.1, 2.2, U.floorY + 0.5, 26.4, M.darkMetal, { collider: false, cast: false, receive: false });
    this._addBoxMesh(0.9, 0.8, 0.9, 3.4, U.floorY + 0.4, 26.6, M.concrete, { collider: false, cast: false, receive: false });

    // 지하 포인트 라이트
    const q = this.rendererEngine.quality;
    if (q.maxLights >= 1) {
      const pl = new THREE.PointLight(0xa9e4ff, 85, 30, 2);
      pl.position.set(9, U.ceilY - 0.8, 20);
      this.group.add(pl);
      this.lights.push(pl);
    }
  }

  /* ------------------------- 가로등 ------------------------- */
  _buildLamps() {
    const positions = [];
    for (let bi = -GRID; bi <= GRID; bi++) {
      for (let bj = -GRID; bj <= GRID; bj++) {
        const cx = bi * STEP, cz = bj * STEP;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            positions.push({ x: cx + sx * 16.9, z: cz + sz * 16.9, dx: sx, dz: sz });
          }
        }
      }
    }
    const n = positions.length;
    const poleGeo = new THREE.CylinderGeometry(0.085, 0.11, 6.4, 6);
    const armGeo = new THREE.BoxGeometry(0.09, 0.09, 1.5);
    const headGeo = new THREE.BoxGeometry(0.46, 0.12, 0.62);

    const poles = new THREE.InstancedMesh(poleGeo, this.mats.lampPole, n);
    const arms = new THREE.InstancedMesh(armGeo, this.mats.lampPole, n);
    const heads = new THREE.InstancedMesh(headGeo, this.mats.lampHead, n);
    poles.castShadow = true; arms.castShadow = true;
    poles.frustumCulled = false; arms.frustumCulled = false; heads.frustumCulled = false;

    positions.forEach((p, i) => {
      const yaw = Math.atan2(p.dx, p.dz);
      // 기둥
      _pos.set(p.x, 3.2, p.z); _scl.set(1, 1, 1); _q.identity();
      _m4.compose(_pos, _q, _scl); poles.setMatrixAt(i, _m4);
      // 팔 (기둥 상단에서 도로 방향으로)
      _q.setFromEuler(_eul.set(0, yaw, 0));
      _pos.set(p.x + p.dx * 0.72, 6.32, p.z + p.dz * 0.72);
      _m4.compose(_pos, _q, _scl); arms.setMatrixAt(i, _m4);
      // 헤드
      _pos.set(p.x + p.dx * 1.42, 6.24, p.z + p.dz * 1.42);
      _m4.compose(_pos, _q, _scl); heads.setMatrixAt(i, _m4);
    });
    poles.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    this.group.add(poles, arms, heads);

    // 충돌 + 파괴 가능 프롭
    positions.forEach((p, i) => {
      const col = this._addStaticBox(p.x - 0.16, 0, p.z - 0.16, p.x + 0.16, 6.4, p.z + 0.16, 'lamp');
      const prop = {
        kind: 'lamp', x: p.x, y: 3.2, z: p.z, radius: 0.6, alive: true, col,
        hide: () => {
          _scl.set(0, 0, 0); _q.identity(); _pos.set(p.x, -999, p.z);
          _m4.compose(_pos, _q, _scl);
          poles.setMatrixAt(i, _m4); arms.setMatrixAt(i, _m4); heads.setMatrixAt(i, _m4);
          poles.instanceMatrix.needsUpdate = true; arms.instanceMatrix.needsUpdate = true; heads.instanceMatrix.needsUpdate = true;
          col.alive = false;
        }
      };
      this.props.push(prop);
    });
  }

  /* ------------------------- 나무 / 벤치 ------------------------- */
  _buildTreesAndBenches() {
    // 공원 나무 (경로·계단·스폰 지점 피함)
    const treeSpots = [
      [-11.5, -11.5], [-6.2, -12.8], [8.6, -12.2], [12.6, -7.4], [12.8, -12.8],
      [-12.4, 8.8], [-9.6, 13.2], [4.2, 14.2], [-13.0, -2.8], [-5.6, 8.4], [13.4, 8.6],
      // 로비 앞 광장
      [-13.2, -36.5], [13.2, -36.5], [-13.4, -64.5], [13.4, -64.5]
    ];
    const rng = mulberry32(77123);
    const n = treeSpots.length;
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 3.4, 7);
    const leafGeo = new THREE.IcosahedronGeometry(1, 1);
    const trunks = new THREE.InstancedMesh(trunkGeo, this.mats.trunk, n);
    const leaves = new THREE.InstancedMesh(leafGeo, this.mats.leaf, n * 2);
    trunks.castShadow = true; leaves.castShadow = true; leaves.receiveShadow = true;
    trunks.frustumCulled = false; leaves.frustumCulled = false;
    const leafColors = [new THREE.Color(0x3f8a3d), new THREE.Color(0x4f9a48), new THREE.Color(0x357a38), new THREE.Color(0x5aa64b)];

    treeSpots.forEach(([tx, tz], i) => {
      const s = 0.85 + rng() * 0.45;
      _q.identity();
      _pos.set(tx, 1.7 * s, tz); _scl.set(s, s, s);
      _m4.compose(_pos, _q, _scl); trunks.setMatrixAt(i, _m4);

      // 잎 2겹
      _pos.set(tx, (4.0 + rng() * 0.3) * s, tz); _scl.set(2.2 * s, 1.9 * s, 2.2 * s);
      _q.setFromEuler(_eul.set(rng(), rng() * 6, rng() * 0.4));
      _m4.compose(_pos, _q, _scl); leaves.setMatrixAt(i * 2, _m4);
      leaves.setColorAt(i * 2, leafColors[Math.floor(rng() * leafColors.length)]);

      _pos.set(tx + (rng() - 0.5) * 0.8, (5.3 + rng() * 0.4) * s, tz + (rng() - 0.5) * 0.8);
      _scl.set(1.5 * s, 1.4 * s, 1.5 * s);
      _m4.compose(_pos, _q, _scl); leaves.setMatrixAt(i * 2 + 1, _m4);
      leaves.setColorAt(i * 2 + 1, leafColors[Math.floor(rng() * leafColors.length)]);

      const col = this._addStaticBox(tx - 0.42, 0, tz - 0.42, tx + 0.42, 3.2, tz + 0.42, 'tree');
      this.props.push({
        kind: 'tree', x: tx, y: 3.0, z: tz, radius: 1.4, alive: true, col,
        hide: () => {
          _scl.set(0, 0, 0); _q.identity(); _pos.set(tx, -999, tz); _m4.compose(_pos, _q, _scl);
          trunks.setMatrixAt(i, _m4);
          leaves.setMatrixAt(i * 2, _m4);
          leaves.setMatrixAt(i * 2 + 1, _m4);
          trunks.instanceMatrix.needsUpdate = true; leaves.instanceMatrix.needsUpdate = true;
          col.alive = false;
        }
      });
    });
    if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
    trunks.instanceMatrix.needsUpdate = true; leaves.instanceMatrix.needsUpdate = true;
    this.group.add(trunks, leaves);

    // 벤치 (공원 광장 주변 5개 + 로비 앞 2개)
    const benchSpots = [
      { x: -3.6, z: -7.8, rot: 0 },
      { x: 3.6, z: 15.2, rot: Math.PI },
      { x: -7.8, z: 3.2, rot: Math.PI / 2 },
      { x: 15.0, z: 3.4, rot: -Math.PI / 2 },
      { x: -4.6, z: 13.4, rot: Math.PI / 2 },
      { x: -5.2, z: -37.0, rot: 0 },
      { x: 5.2, z: -37.0, rot: 0 }
    ];
    const nb = benchSpots.length;
    const seatGeo = new THREE.BoxGeometry(2.3, 0.14, 0.66);
    const backGeo = new THREE.BoxGeometry(2.3, 0.5, 0.12);
    const seats = new THREE.InstancedMesh(seatGeo, this.mats.bench, nb);
    const backs = new THREE.InstancedMesh(backGeo, this.mats.bench, nb);
    seats.castShadow = true; backs.castShadow = true; seats.frustumCulled = false; backs.frustumCulled = false;
    benchSpots.forEach((b, i) => {
      _q.setFromEuler(_eul.set(0, b.rot, 0));
      _scl.set(1, 1, 1);
      _pos.set(b.x, 0.47, b.z); _m4.compose(_pos, _q, _scl); seats.setMatrixAt(i, _m4);
      // 등받이는 로컬 -z 쪽
      const bx = b.x - Math.sin(b.rot) * 0.34;
      const bz = b.z - Math.cos(b.rot) * 0.34;
      _pos.set(bx, 0.82, bz); _m4.compose(_pos, _q, _scl); backs.setMatrixAt(i, _m4);
      const col = this._addStaticBox(b.x - 1.2, 0, b.z - 0.6, b.x + 1.2, 0.6, b.z + 0.6, 'bench');
      this.props.push({
        kind: 'bench', x: b.x, y: 0.4, z: b.z, radius: 1.1, alive: true, col,
        hide: () => {
          _scl.set(0, 0, 0); _pos.set(b.x, -999, b.z); _m4.compose(_pos, IDENTITY_Q, _scl);
          seats.setMatrixAt(i, _m4); backs.setMatrixAt(i, _m4);
          seats.instanceMatrix.needsUpdate = true; backs.instanceMatrix.needsUpdate = true;
          col.alive = false;
        }
      });
    });
    seats.instanceMatrix.needsUpdate = true; backs.instanceMatrix.needsUpdate = true;
    this.group.add(seats, backs);
  }

  /* ------------------------- 자동차 ------------------------- */
  _buildCars() {
    const rng = mulberry32(4242);
    // 도로 가장자리 주차 차량 (도로 중심에서 ±2.7m 차선)
    const spots = [];
    // 세로 도로 x = ±24, ±72
    for (const rx of [-72, -24, 24, 72]) {
      for (const z of [-86, -52, -6, 38, 78]) {
        if (rng() < 0.25) continue;
        const lane = rng() < 0.5 ? -2.7 : 2.7;
        // 교차로 근처 제외
        if (Math.abs(Math.abs(z) - 24) < 12 || Math.abs(Math.abs(z) - 72) < 12) continue;
        spots.push({ x: rx + lane, z, rot: 0 });
      }
    }
    // 가로 도로 z = ±24, ±72
    for (const rz of [-72, -24, 24, 72]) {
      for (const x of [-82, -44, 2, 44, 86]) {
        if (rng() < 0.25) continue;
        const lane = rng() < 0.5 ? -2.7 : 2.7;
        if (Math.abs(Math.abs(x) - 24) < 12 || Math.abs(Math.abs(x) - 72) < 12) continue;
        spots.push({ x, z: rz + lane, rot: Math.PI / 2 });
      }
    }
    const n = spots.length;
    const bodyGeo = new THREE.BoxGeometry(1.9, 0.62, 4.3);
    const cabinGeo = new THREE.BoxGeometry(1.68, 0.5, 2.15);
    const wheelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 10);
    wheelGeo.rotateZ(Math.PI / 2);

    const bodies = new THREE.InstancedMesh(bodyGeo, this.mats.carBody, n);
    const cabins = new THREE.InstancedMesh(cabinGeo, this.mats.carGlass, n);
    const wheels = new THREE.InstancedMesh(wheelGeo, this.mats.wheel, n * 4);
    bodies.castShadow = true; cabins.castShadow = true;
    bodies.frustumCulled = false; cabins.frustumCulled = false; wheels.frustumCulled = false;
    const palette = [0xd9dde2, 0x9aa1a8, 0x1d2127, 0xb8322e, 0x2b4a7a, 0xe0c468, 0x3e6b4a, 0xefe9e0];

    spots.forEach((s, i) => {
      const c = new THREE.Color(palette[Math.floor(rng() * palette.length)]);
      _q.setFromEuler(_eul.set(0, s.rot, 0));
      _scl.set(1, 1, 1);
      _pos.set(s.x, 0.64, s.z); _m4.compose(_pos, _q, _scl); bodies.setMatrixAt(i, _m4); bodies.setColorAt(i, c);
      _pos.set(s.x, 1.17, s.z - Math.cos(s.rot) * 0.25); _m4.compose(_pos, _q, _scl); cabins.setMatrixAt(i, _m4);

      const cos = Math.cos(s.rot), sin = Math.sin(s.rot);
      const wheelOffsets = [[-0.92, 1.36], [0.92, 1.36], [-0.92, -1.36], [0.92, -1.36]];
      wheelOffsets.forEach(([lx, lz], k) => {
        const wx = s.x + lx * cos + lz * sin;
        const wz = s.z - lx * sin + lz * cos;
        _q.setFromEuler(_eul.set(0, s.rot, 0));
        _pos.set(wx, 0.33, wz); _m4.compose(_pos, _q, _scl);
        wheels.setMatrixAt(i * 4 + k, _m4);
      });

      const halfW = s.rot === 0 ? 1.0 : 2.2;
      const halfD = s.rot === 0 ? 2.2 : 1.0;
      const col = this._addStaticBox(s.x - halfW, 0, s.z - halfD, s.x + halfW, 1.5, s.z + halfD, 'car');
      this.props.push({
        kind: 'car', x: s.x, y: 0.8, z: s.z, radius: 1.8, alive: true, col,
        hide: () => {
          _scl.set(0, 0, 0); _q.identity(); _pos.set(s.x, -999, s.z); _m4.compose(_pos, _q, _scl);
          bodies.setMatrixAt(i, _m4); cabins.setMatrixAt(i, _m4);
          for (let k = 0; k < 4; k++) wheels.setMatrixAt(i * 4 + k, _m4);
          bodies.instanceMatrix.needsUpdate = true; cabins.instanceMatrix.needsUpdate = true; wheels.instanceMatrix.needsUpdate = true;
          col.alive = false;
        }
      });
    });
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    bodies.instanceMatrix.needsUpdate = true; cabins.instanceMatrix.needsUpdate = true; wheels.instanceMatrix.needsUpdate = true;
    this.group.add(bodies, cabins, wheels);
  }

  /* ================================================================ */
  /*  충돌 시스템 (공간 해시 + AABB)                                    */
  /* ================================================================ */
  _bucketKey(ix, iz) {
    return (ix + 1024) * 4096 + (iz + 1024);
  }

  _hashInsert(col) {
    const ix0 = Math.floor((col.x - col.hx) / HASH_CELL);
    const ix1 = Math.floor((col.x + col.hx) / HASH_CELL);
    const iz0 = Math.floor((col.z - col.hz) / HASH_CELL);
    const iz1 = Math.floor((col.z + col.hz) / HASH_CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = this._bucketKey(ix, iz);
        let arr = this.hash.get(k);
        if (!arr) { arr = []; this.hash.set(k, arr); }
        arr.push(col);
      }
    }
  }

  _addStaticBox(minX, minY, minZ, maxX, maxY, maxZ, tag = 'struct') {
    const col = {
      isStatic: true,
      alive: true,
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      z: (minZ + maxZ) / 2,
      hx: (maxX - minX) / 2,
      hy: (maxY - minY) / 2,
      hz: (maxZ - minZ) / 2,
      minY, maxY,
      tag,
      _q: 0
    };
    this.staticColliders.push(col);
    return col;
  }

  _registerStaticColliders() {
    for (const c of this.cells) this._hashInsert(c);
    for (const s of this.staticColliders) this._hashInsert(s);
  }

  queryColliders(minX, maxX, minZ, maxZ) {
    const out = [];
    const qid = ++this._qid;
    const ix0 = Math.floor(minX / HASH_CELL);
    const ix1 = Math.floor(maxX / HASH_CELL);
    const iz0 = Math.floor(minZ / HASH_CELL);
    const iz1 = Math.floor(maxZ / HASH_CELL);
    const maxBuckets = 400;
    let count = 0;
    for (let ix = ix0; ix <= ix1 && count < maxBuckets; ix++) {
      for (let iz = iz0; iz <= iz1 && count < maxBuckets; iz++, count++) {
        const arr = this.hash.get(this._bucketKey(ix, iz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const c = arr[i];
          if (!c.alive || c._q === qid) continue;
          c._q = qid;
          out.push(c);
        }
      }
    }
    return out;
  }

  /** 수평 충돌 해결: pos(발 위치). 밟고 오를 수 있는(stepH 이하) 콜라이더는 무시 */
  resolveHorizontal(pos, radius, height, stepH) {
    const r = radius;
    const list = this.queryColliders(pos.x - r - 1, pos.x + r + 1, pos.z - r - 1, pos.z + r + 1);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.maxY <= pos.y + stepH + 0.001) continue;      // 낮은 턱 → 올라감
      if (c.minY >= pos.y + height - 0.001) continue;      // 머리 위
      const px = clamp(pos.x, c.x - c.hx, c.x + c.hx);
      const pz = clamp(pos.z, c.z - c.hz, c.z + c.hz);
      let dx = pos.x - px;
      let dz = pos.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-9) {
        const d = Math.sqrt(d2);
        const push = r - d;
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      } else {
        // 중심이 AABB 내부 → 가장 얇은 관통축으로 밀어냄
        const penL = pos.x - (c.x - c.hx);
        const penR = (c.x + c.hx) - pos.x;
        const penB = pos.z - (c.z - c.hz);
        const penF = (c.z + c.hz) - pos.z;
        const m = Math.min(penL, penR, penB, penF);
        if (m === penL) pos.x = c.x - c.hx - r;
        else if (m === penR) pos.x = c.x + c.hx + r;
        else if (m === penB) pos.z = c.z - c.hz - r;
        else pos.z = c.z + c.hz + r;
      }
    }
  }

  /** 위로 이동할 때 천장에 막히면 그 y를 반환 (없으면 null) */
  ceilingAt(x, z, radius, fromY, toY) {
    const list = this.queryColliders(x - radius - 1, x + radius + 1, z - radius - 1, z + radius + 1);
    let best = null;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.minY < fromY - 0.02 || c.minY > toY + 0.001) continue;
      const px = clamp(x, c.x - c.hx, c.x + c.hx);
      const pz = clamp(z, c.z - c.hz, c.z + c.hz);
      const dx = x - px, dz = z - pz;
      if (dx * dx + dz * dz > radius * radius) continue;
      if (best === null || c.minY < best) best = c.minY;
    }
    return best;
  }

  inHole(x, z) {
    return x > HOLE.x0 && x < HOLE.x1 && z > HOLE.z0 && z < HOLE.z1;
  }

  /** 발 위치 주변에서 밟을 수 있는 가장 높은 바닥(y) — feetY + stepH 이하만 */
  probeFloor(x, z, feetY, stepH, radius) {
    let best = -Infinity;
    const limit = feetY + stepH + 0.002;
    // (1) 기본 지면 y = 0 (계단 구멍 제외) — 5개 지점 샘플
    if (limit >= -0.002) {
      const o = radius * 0.55;
      const pts = [[0, 0], [o, 0], [-o, 0], [0, o], [0, -o]];
      for (let i = 0; i < pts.length; i++) {
        const px = x + pts[i][0];
        const pz = z + pts[i][1];
        if (!this.inHole(px, pz)) { best = 0; break; }
      }
    }
    // (2) 콜라이더 상단
    const list = this.queryColliders(x - radius - 1, x + radius + 1, z - radius - 1, z + radius + 1);
    const r2 = (radius * 0.8) * (radius * 0.8);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.maxY > limit) continue;
      if (c.maxY <= best) continue;
      const px = clamp(x, c.x - c.hx, c.x + c.hx);
      const pz = clamp(z, c.z - c.hz, c.z + c.hz);
      const dx = x - px, dz = z - pz;
      if (dx * dx + dz * dz <= r2) best = c.maxY;
    }
    return best;
  }

  /* ================================================================ */
  /*  파괴 API                                                         */
  /* ================================================================ */
  _writeCellMatrix(cell, forceZero = false) {
    if (!cell.mesh) return;
    if (!cell.alive || forceZero) {
      _pos.set(cell.x, -999, cell.z);
      _scl.set(0, 0, 0);
    } else {
      _pos.set(cell.x, cell.y, cell.z);
      _scl.set(CELL_W, CELL_H, CELL_D);
    }
    _m4.compose(_pos, IDENTITY_Q, _scl);
    cell.mesh.setMatrixAt(cell.inst, _m4);
    cell.mesh.instanceMatrix.needsUpdate = true;
  }

  /** 셀 하나 제거 + 같은 기둥 위층 낙하 예약. 실제 파편 생성은 onCellCollapsed 등에서 처리 */
  destroyCell(cell, opts = {}) {
    if (!cell || !cell.alive) return false;
    cell.alive = false;
    cell.fall = null;
    this._writeCellMatrix(cell, true);
    if (cell.building) cell.building.destroyedCount++;

    // 같은 기둥의 윗층 셀들 → 한 칸씩 낙하
    if (!opts.noCollapse && cell.building) {
      const colKey = `${cell.col}:${cell.row}`;
      const column = cell.building.columns.get(colKey);
      if (column) {
        let above = 0;
        for (let i = 0; i < column.length; i++) {
          const c = column[i];
          if (c === cell || !c.alive) continue;
          if (c.floor > cell.floor) {
            this._startFall(c);
            above++;
          }
        }
        if (above > 0 && this.onCollapseRumble) this.onCollapseRumble(cell.x, cell.y, cell.z, Math.min(1, above / 4));
      }
    }
    return true;
  }

  _startFall(cell) {
    if (cell.fall) return;
    if (cell.y - cell.hy - CELL_H < -0.05) {
      // 이미 땅 바로 위 → 즉시 붕괴 처리
      cell.fall = { t: 0, dur: 0.05, fromY: cell.y, toY: cell.y - CELL_H, started: false };
    } else {
      cell.fall = { t: 0, dur: 0.3, fromY: cell.y, toY: cell.y - CELL_H, started: false };
    }
    this._falling.push(cell);
  }

  update(dt) {
    // 낙하 중인 셀 애니메이션 (새로 push 되는 셀은 새 배열로)
    if (this._falling.length) {
      const list = this._falling;
      this._falling = [];
      for (let i = 0; i < list.length; i++) {
        const cell = list[i];
        const f = cell.fall;
        if (!f || !cell.alive) continue;
        f.t += dt;
        const k = Math.min(1, f.t / f.dur);
        const ease = k * k; // 가속 낙하
        cell.y = f.fromY + (f.toY - f.fromY) * ease;
        cell.minY = cell.y - cell.hy;
        cell.maxY = cell.y + cell.hy;
        if (k >= 1) {
          cell.fall = null;
          cell.y = f.toY;
          cell.minY = cell.y - cell.hy;
          cell.maxY = cell.y + cell.hy;
          if (cell.y - cell.hy <= 0.01) {
            // 땅에 닿음 → 완전 붕괴 (윗층은 다음 낙하로 이어짐)
            this.destroyCell(cell, { noCollapse: false });
            if (this.onCellCollapsed) this.onCellCollapsed(cell);
          } else {
            this._writeCellMatrix(cell);
            this._falling.push(cell);
          }
        } else {
          this._writeCellMatrix(cell);
          this._falling.push(cell);
        }
      }
    }
  }

  /** 폭발/참격 범위 안의 프롭(차·나무·가로등·벤치) 파괴 → 파괴된 프롭 목록 반환 */
  hitProps(cx, cy, cz, radius) {
    const destroyed = [];
    const r2 = radius * radius;
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (!p.alive) continue;
      const dx = p.x - cx, dy = (p.y - cy) * 0.6, dz = p.z - cz;
      const rr = radius + p.radius;
      if (dx * dx + dy * dy + dz * dz <= rr * rr) {
        p.alive = false;
        try { p.hide(); } catch (e) { /* noop */ }
        destroyed.push(p);
      }
    }
    return destroyed;
  }

  /** (x,z)에 실제로 밟을 수 있는 지면(y≈0)이 있는지 (계단 구멍 제외) */
  hasGround(x, z) {
    return !this.inHole(x, z);
  }

  /** (x,z) 주변 반경에 건물이 없는지 검사 — 주령 소환 위치 탐색용 */
  isFreeSpot(x, z, radius = 2.2, height = 4) {
    const list = this.queryColliders(x - radius, x + radius, z - radius, z + radius);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c.alive) continue;
      if (c.minY > height || c.maxY < 0.3) continue;
      const px = clamp(x, c.x - c.hx, c.x + c.hx);
      const pz = clamp(z, c.z - c.hz, c.z + c.hz);
      const dx = x - px, dz = z - pz;
      if (dx * dx + dz * dz < radius * radius) return false;
    }
    return true;
  }

  /* ------------------------- 리셋 / 정리 ------------------------- */
  reset() {
    this.build();
    return this.getSpawn();
  }

  getSpawn() {
    return { x: this.spawnPoint.x, y: this.spawnPoint.y, z: this.spawnPoint.z, yaw: this.spawnYaw };
  }

  dispose() {
    if (this.group) this._teardown();
    for (const k in this.tex) {
      const v = this.tex[k];
      if (v && v.isTexture) v.dispose();
      else if (v && typeof v === 'object') Object.values(v).forEach((t) => t.dispose && t.dispose());
    }
    try { this.cellGeometry.dispose(); } catch (e) { /* noop */ }
  }
}
