/*
 * JUJUTSU: AWAKENING — 도시 월드 (절차적 현대 도시 + 파괴 가능한 건물 셀 + 충돌) · v3.0.0
 * ==============================================================================
 * · v3.0.0 "실사풍" 리모델링:
 *   - 건축 디테일: 유리 커튼월 멀리언(세로 금속 핀)·층별 스팬드럴 밴드·발코니/테라스·세트백 크라운·
 *     1층 캐노피·어닝·네온 간판·옥상 파라펫/실외기/안테나/계단실
 *   - 가로수/공원 나무: 휘어진 Tube 줄기 + 다층 가지 + 알파 잎 클러스터 카드(겹친 나뭇잎 스프라이트)
 *   - 도로: 젖은 아스팔트 반사 웅덩이(puddle)·가드레일·신호등·버스정류장·가로등 헤일로
 *   - 조명 프리셋(황혼/밤/주간) 연동: 창문 실내광·간판 네온·가로등 글로우·젖은 노면 반사 (applyLighting)
 * · 도시 전체가 시드(seed) 기반으로 절차 생성됩니다. 새로고침/도시 리셋 시 같은 도시가 다시 만들어집니다.
 * · 모든 건물은 6m × 4.5m × 6m "셀" 블록을 InstancedMesh로 쌓아 만들고,
 *   파괴 시 해당 인스턴스를 제거(스케일 0)하고 위층 셀을 낙하(붕괴)시킵니다.
 * · 중앙 공원에는 지하 공간(B4)으로 내려가는 계단이 있고, 공원 북쪽 블록에는
 *   안으로 들어갈 수 있는 1층 로비 타워가 있습니다.
 * · 충돌: 공간 해시(spatial hash) + AABB. 플레이어·주령 모두 이 시스템을 씁니다.
 */
import * as THREE from '../vendor/three.js';
import { rayAABB, raySphere } from './raycast.js';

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
/* ------------------------------------------------------------------ */
/*  절차적 고해상도 PBR 텍스처 (알베도 + 범프 + 러프니스 + 발광)            */
/* ------------------------------------------------------------------ */

/** 도로 아스팔트 PBR — 입자감·타이어 자국·보수 패치·균열·젖은 반사(러프니스) */
function createAsphaltPBR() {
  const A = makeCanvas(1024, 1024), B = makeCanvas(512, 512), R = makeCanvas(512, 512);
  const a = A.getContext('2d'), b = B.getContext('2d'), r = R.getContext('2d');

  // ---- 알베도 ----
  a.fillStyle = '#34373d';
  a.fillRect(0, 0, 1024, 1024);
  noisePixels(a, 1024, 1024, 12, 0.3);
  // 골재 점 (입자감)
  for (let i = 0; i < 9000; i++) {
    const v = Math.random();
    a.fillStyle = v > 0.55 ? 'rgba(150,154,160,0.30)' : 'rgba(14,16,20,0.42)';
    const s = 0.8 + Math.random() * 1.8;
    a.fillRect(Math.random() * 1024, Math.random() * 1024, s, s);
  }
  // 보수 패치 (경계선 · 밝기 차)
  const patches = [[70, 600, 360, 240], [640, 140, 300, 200], [520, 700, 210, 150]];
  for (const [px, py, pw, ph] of patches) {
    a.fillStyle = 'rgba(24,26,30,0.5)';
    a.fillRect(px, py, pw, ph);
    a.strokeStyle = 'rgba(10,11,13,0.8)';
    a.lineWidth = 4;
    a.strokeRect(px, py, pw, ph);
    a.fillStyle = 'rgba(80,84,90,0.12)';
    a.fillRect(px + 4, py + 4, pw - 8, ph - 8);
  }
  // 타이어 자국 (차선 방향 세로로 길게 — 두 줄)
  for (const tx of [340, 430, 760, 850]) {
    const g = a.createLinearGradient(tx - 34, 0, tx + 34, 0);
    g.addColorStop(0, 'rgba(10,11,13,0)');
    g.addColorStop(0.5, 'rgba(10,11,13,0.42)');
    g.addColorStop(1, 'rgba(10,11,13,0)');
    a.fillStyle = g;
    a.fillRect(tx - 34, 0, 68, 1024);
  }
  // 균열
  a.strokeStyle = 'rgba(8,9,11,0.8)';
  for (let i = 0; i < 9; i++) {
    a.lineWidth = 1.2 + Math.random() * 2.2;
    a.beginPath();
    let x = Math.random() * 1024, y = Math.random() * 1024;
    a.moveTo(x, y);
    for (let k = 0; k < 9; k++) {
      x += (Math.random() - 0.5) * 110;
      y += (Math.random() - 0.5) * 110;
      a.lineTo(x, y);
    }
    a.stroke();
  }
  // 기름 얼룩
  for (let i = 0; i < 10; i++) {
    const x = Math.random() * 1024, y = Math.random() * 1024;
    const g = a.createRadialGradient(x, y, 0, x, y, 34 + Math.random() * 40);
    g.addColorStop(0, 'rgba(8,9,12,0.34)');
    g.addColorStop(1, 'rgba(8,9,12,0)');
    a.fillStyle = g;
    a.beginPath(); a.arc(x, y, 80, 0, Math.PI * 2); a.fill();
  }

  // ---- 러프니스 (밝음=거침 / 어두움=젖어 매끄러움) ----
  r.fillStyle = 'rgb(206,206,206)';
  r.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 2600; i++) {
    const v = 170 + Math.floor(Math.random() * 70);
    r.fillStyle = `rgba(${v},${v},${v},0.5)`;
    r.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // 젖은 웅덩이 (반사가 번들거리는 낮은 러프니스 영역)
  for (let i = 0; i < 12; i++) {
    const x = Math.random() * 512, y = Math.random() * 512;
    const rad = 26 + Math.random() * 70;
    const g = r.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(26,26,26,0.92)');
    g.addColorStop(0.65, 'rgba(60,60,60,0.7)');
    g.addColorStop(1, 'rgba(180,180,180,0)');
    r.fillStyle = g;
    r.beginPath();
    r.ellipse(x, y, rad, rad * (0.45 + Math.random() * 0.5), Math.random() * 3, 0, Math.PI * 2);
    r.fill();
  }
  // 타이어 자국 주변 살짝 젖은 반사
  for (const tx of [170, 215, 380, 425]) {
    const g = r.createLinearGradient(tx - 16, 0, tx + 16, 0);
    g.addColorStop(0, 'rgba(70,70,70,0)');
    g.addColorStop(0.5, 'rgba(70,70,70,0.55)');
    g.addColorStop(1, 'rgba(70,70,70,0)');
    r.fillStyle = g;
    r.fillRect(tx - 16, 0, 32, 512);
  }

  // ---- 범프 ----
  b.fillStyle = 'rgb(128,128,128)';
  b.fillRect(0, 0, 512, 512);
  const img = b.getImageData(0, 0, 512, 512);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 70;
    d[i] = d[i + 1] = d[i + 2] = clamp(128 + n, 0, 255);
  }
  b.putImageData(img, 0, 0);
  for (const [px, py, pw, ph] of patches) {
    b.strokeStyle = 'rgba(40,40,40,0.9)';
    b.lineWidth = 3;
    b.strokeRect(px / 2, py / 2, pw / 2, ph / 2);
  }
  for (let i = 0; i < 7; i++) {
    b.strokeStyle = 'rgba(30,30,30,0.8)';
    b.lineWidth = 1.2;
    b.beginPath();
    let x = Math.random() * 512, y = Math.random() * 512;
    b.moveTo(x, y);
    for (let k = 0; k < 8; k++) { x += (Math.random() - 0.5) * 60; y += (Math.random() - 0.5) * 60; b.lineTo(x, y); }
    b.stroke();
  }
  return { albedo: A, bump: B, rough: R };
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
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = 'rgba(86,64,40,0.12)';
    ctx.beginPath();
    ctx.ellipse(Math.random() * S, Math.random() * S, 20 + Math.random() * 40, 12 + Math.random() * 24, Math.random() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

/** 보도 타일 PBR — 타일 줄눈·오염·젖은 얼룩 */
function createPavementPBR() {
  const A = makeCanvas(512, 512), B = makeCanvas(256, 256), R = makeCanvas(256, 256);
  const a = A.getContext('2d'), b = B.getContext('2d'), r = R.getContext('2d');
  a.fillStyle = '#9da1a6';
  a.fillRect(0, 0, 512, 512);
  noisePixels(a, 512, 512, 10, 0.25);
  // 2×2 타일 + 미세 타일
  a.strokeStyle = 'rgba(52,56,62,0.75)';
  a.lineWidth = 5;
  a.strokeRect(0, 0, 512, 512);
  a.beginPath();
  a.moveTo(256, 0); a.lineTo(256, 512);
  a.moveTo(0, 256); a.lineTo(512, 256);
  a.stroke();
  a.strokeStyle = 'rgba(255,255,255,0.14)';
  a.lineWidth = 2;
  for (const ox of [0, 256]) for (const oy of [0, 256]) {
    a.strokeRect(ox + 12, oy + 12, 232, 232);
    a.beginPath(); a.moveTo(ox + 128, oy + 8); a.lineTo(ox + 128, oy + 248); a.stroke();
  }
  // 얼룩 / 오염
  for (let i = 0; i < 16; i++) {
    const x = Math.random() * 512, y = Math.random() * 512;
    const g = a.createRadialGradient(x, y, 0, x, y, 30 + Math.random() * 60);
    g.addColorStop(0, 'rgba(60,62,66,0.22)');
    g.addColorStop(1, 'rgba(60,62,66,0)');
    a.fillStyle = g; a.beginPath(); a.arc(x, y, 90, 0, Math.PI * 2); a.fill();
  }
  // 범프: 줄눈 골
  b.fillStyle = 'rgb(150,150,150)';
  b.fillRect(0, 0, 256, 256);
  b.strokeStyle = 'rgb(30,30,30)';
  b.lineWidth = 4;
  b.strokeRect(0, 0, 256, 256);
  b.beginPath(); b.moveTo(128, 0); b.lineTo(128, 256); b.moveTo(0, 128); b.lineTo(256, 128); b.stroke();
  b.strokeStyle = 'rgb(190,190,190)';
  b.lineWidth = 2;
  for (const ox of [0, 128]) for (const oy of [0, 128]) b.strokeRect(ox + 7, oy + 7, 114, 114);
  const bimg = b.getImageData(0, 0, 256, 256);
  for (let i = 0; i < bimg.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 24;
    bimg.data[i] = bimg.data[i + 1] = bimg.data[i + 2] = clamp(bimg.data[i] + n, 0, 255);
  }
  b.putImageData(bimg, 0, 0);
  // 러프니스: 약간 젖은 보도 (줄눈/얼룩 근처가 더 매끄러움)
  r.fillStyle = 'rgb(196,196,196)';
  r.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9; i++) {
    const x = Math.random() * 256, y = Math.random() * 256;
    const rad = 18 + Math.random() * 44;
    const g = r.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(50,50,50,0.8)');
    g.addColorStop(1, 'rgba(196,196,196,0)');
    r.fillStyle = g; r.beginPath(); r.ellipse(x, y, rad, rad * 0.7, Math.random() * 3, 0, Math.PI * 2); r.fill();
  }
  return { albedo: A, bump: B, rough: R };
}

function createMarbleCanvas() {
  const S = 512;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#232830';
  ctx.fillRect(0, 0, S, S);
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
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = 'rgba(20,30,34,0.18)';
    ctx.beginPath();
    ctx.ellipse(Math.random() * S, Math.random() * S, 20 + Math.random() * 50, 10 + Math.random() * 30, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

/**
 * 건물 파사드 PBR 아틀라스 (1024×1024)
 *  - 상단 y 0..788 : 파사드 (v 0.23..1)
 *  - 하단 왼쪽 x 0..512    : 지붕   (u 0..0.5, v 0..0.23)
 *  - 하단 오른쪽 x 512..1024: 바닥면 (u 0.5..1, v 0..0.23)
 * 반환: { albedo, bump, rough, emissive } 캔버스
 */
function createFacadePBR(style) {
  const S = 1024, FH = 788;
  const albedo = makeCanvas(S, S), bump = makeCanvas(512, 512), rough = makeCanvas(512, 512), emis = makeCanvas(512, 512);
  const A = albedo.getContext('2d'), B = bump.getContext('2d'), R = rough.getContext('2d'), E = emis.getContext('2d');

  const palettes = {
    glass:       { wall: '#17334d', pane: ['#a9d0ea', '#4c7fa8', '#1e3d5c', '#15304a'], frame: '#0c1723', slab: '#0b141f', metal: '#8fa0b2' },
    concrete:    { wall: '#8f9295', pane: ['#2b4a68', '#203247', '#101c2a'], frame: '#4d5155', slab: '#6f7377', metal: '#c0c3c7' },
    brick:       { wall: '#8c4a37', pane: ['#2a445e', '#1c2a3a', '#101c2a'], frame: '#d8cdbd', slab: '#7a4030', metal: '#e2d8c8' },
    residential: { wall: '#d4c4a4', pane: ['#3a5670', '#27384a', '#101c2a'], frame: '#6a5a48', slab: '#b3a17e', metal: '#f0e8d6' }
  };
  const p = palettes[style] || palettes.concrete;
  const rnd = mulberry32(style.length * 7919 + style.charCodeAt(0));

  // 어느 창이 불이 켜져 있는지 (에미시브)
  const lit = [rnd() < 0.5, rnd() < 0.45];

  const drawFacade = (ctx, k, mode) => {
    const rect = (x, y, w, h, fill) => { ctx.fillStyle = fill; ctx.fillRect(x * k, y * k, w * k, h * k); };
    const line = (x1, y1, x2, y2, stroke, lw) => {
      ctx.strokeStyle = stroke; ctx.lineWidth = Math.max(1, lw * k);
      ctx.beginPath(); ctx.moveTo(x1 * k, y1 * k); ctx.lineTo(x2 * k, y2 * k); ctx.stroke();
    };

    // ---------- 벽 기본 ----------
    if (mode === 'albedo') rect(0, 0, S, FH, p.wall);
    else if (mode === 'bump') { rect(0, 0, S, FH, 'rgb(128,128,128)'); }
    else if (mode === 'rough') { rect(0, 0, S, FH, 'rgb(218,218,218)'); }
    else rect(0, 0, S, FH, '#000000');

    if (style === 'brick') {
      for (let y = 0; y < FH; y += 32) {
        if (mode === 'albedo') {
          rect(0, y, S, 3, 'rgba(48,24,17,0.42)');
          const off = (Math.floor(y / 32) % 2) ? 0 : 44;
          for (let x = off; x < S; x += 88) rect(x, y, 3, 32, 'rgba(48,24,17,0.42)');
          for (let i = 0; i < 40; i++) {
            const bx = Math.floor(rnd() * 12) * 88 - 44, by = Math.floor(rnd() * 25) * 32;
            rect(bx, by, 84, 28, rnd() > 0.5 ? 'rgba(160,92,72,0.22)' : 'rgba(74,36,26,0.26)');
          }
        } else if (mode === 'bump') {
          line(0, y, S, y, 'rgba(40,40,40,0.8)', 3);
          const off = (Math.floor(y / 32) % 2) ? 0 : 44;
          for (let x = off; x < S; x += 88) line(x, y, x, y + 32, 'rgba(40,40,40,0.7)', 3);
        } else if (mode === 'rough') {
          for (let i = 0; i < 18; i++) {
            const bx = Math.floor(rnd() * 12) * 88, by = Math.floor(rnd() * 24) * 32;
            rect(bx, by, 86, 30, 'rgba(150,150,150,0.25)');
          }
        }
      }
    } else if (style === 'concrete') {
      if (mode === 'albedo') {
        for (let i = 0; i < 2400; i++) {
          const v = rnd() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
          rect(rnd() * S, rnd() * FH, 3 + rnd() * 8, 3 + rnd() * 8, v);
        }
        // 콘크리트 패널 이음
        for (let y = 0; y < FH; y += 197) rect(0, y, S, 3, 'rgba(40,42,46,0.55)');
        rect(512, 0, 3, FH, 'rgba(40,42,46,0.4)');
        // 비에 젖은 자국 (아래로 흐르는 얼룩)
        for (let i = 0; i < 12; i++) {
          const sx = rnd() * S;
          const g = ctx.createLinearGradient(0, 0, 0, FH * k);
          g.addColorStop(0, 'rgba(40,44,50,0)');
          g.addColorStop(0.3, 'rgba(40,44,50,0.28)');
          g.addColorStop(1, 'rgba(40,44,50,0.08)');
          ctx.fillStyle = g;
          ctx.fillRect(sx * k, 0, (10 + rnd() * 26) * k, FH * k);
        }
      } else if (mode === 'bump') {
        for (let y = 0; y < FH; y += 197) line(0, y, S, y, 'rgba(40,40,40,0.8)', 3);
        const img = ctx.getImageData(0, 0, 512, 512);
        for (let i = 0; i < img.data.length; i += 4) {
          if (img.data[i] < 200) continue;
          const n = (Math.random() - 0.5) * 34;
          img.data[i] = img.data[i + 1] = img.data[i + 2] = clamp(img.data[i] + n, 0, 255);
        }
        ctx.putImageData(img, 0, 0);
      } else if (mode === 'rough') {
        for (let i = 0; i < 10; i++) {
          const sx = rnd() * 512;
          const g = ctx.createLinearGradient(0, 0, 0, 512);
          g.addColorStop(0, 'rgba(120,120,120,0)');
          g.addColorStop(0.4, 'rgba(120,120,120,0.55)');
          g.addColorStop(1, 'rgba(120,120,120,0.1)');
          ctx.fillStyle = g;
          ctx.fillRect(sx, 0, 14 + rnd() * 18, 512);
        }
      }
    } else if (style === 'residential') {
      if (mode === 'albedo') {
        noisePixels(ctx, 1024, 1024, 5, 0);
        // 층 구분 띠 + 발코니 라인
        rect(0, 0, S, 16, 'rgba(150,128,98,0.55)');
        rect(0, FH - 44, S, 14, 'rgba(150,128,98,0.5)');
        for (let i = 0; i < 1400; i++) {
          const v = rnd() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';
          rect(rnd() * S, rnd() * FH, 4 + rnd() * 10, 2 + rnd() * 4, v);
        }
      } else if (mode === 'rough') {
        for (let i = 0; i < 12; i++) rect(rnd() * 512, rnd() * 512, 3, 20 + rnd() * 60, 'rgba(150,150,150,0.2)');
      }
    } else if (style === 'glass') {
      // 커튼월: 세로 멀리언 + 가로 트랜섬은 아래 창 그리기에서 처리
      if (mode === 'bump') {
        rect(0, 0, S, 18, 'rgba(220,220,220,0.8)');
      }
    }

    // ---------- 층간 슬래브 띠 (바닥 경계) ----------
    if (style !== 'glass') {
      if (mode === 'albedo') rect(0, FH - 30, S, 30, p.slab);
      else if (mode === 'bump') rect(0, FH - 30, S, 30, 'rgb(170,170,170)');
      else if (mode === 'rough') rect(0, FH - 30, S, 30, 'rgb(200,200,200)');
    } else {
      // 커튼월 스팬드럴 밴드 (어두운 금속 패널)
      if (mode === 'albedo') { rect(0, FH - 92, S, 92, p.slab); rect(0, FH - 92, S, 6, 'rgba(130,180,220,0.25)'); }
      else if (mode === 'bump') rect(0, FH - 92, S, 92, 'rgb(145,145,145)');
      else if (mode === 'rough') rect(0, FH - 92, S, 92, 'rgb(86,86,86)');
      else if (mode === 'emissive') { /* 스팬드럴은 불빛 없음 */ }
    }

    // ---------- 창문 ----------
    if (style === 'glass') {
      // 통유리 커튼월 — 3열 × 상단/하단
      const mull = [0, 16, 342, 350, 678, 686, 1008];
      const topY = 18, botY = FH - 92;
      for (let col = 0; col < 3; col++) {
        const x0 = [16, 350, 686][col] + 6, x1 = [342, 678, 1008][col] - 6;
        const w = x1 - x0;
        if (mode === 'albedo') {
          const g = ctx.createLinearGradient(0, topY * k, 0, botY * k);
          g.addColorStop(0, '#b6d8ef');
          g.addColorStop(0.3, p.pane[1]);
          g.addColorStop(0.72, p.pane[2]);
          g.addColorStop(1, p.pane[3]);
          ctx.fillStyle = g;
          ctx.fillRect(x0 * k, topY * k, w * k, (botY - topY) * k);
          // 반사 광택 대각선
          ctx.save();
          ctx.beginPath(); ctx.rect(x0 * k, topY * k, w * k, (botY - topY) * k); ctx.clip();
          ctx.fillStyle = 'rgba(255,255,255,0.16)';
          ctx.beginPath();
          ctx.moveTo((x0 + 30) * k, botY * k); ctx.lineTo((x0 + 150) * k, topY * k); ctx.lineTo((x0 + 196) * k, topY * k); ctx.lineTo((x0 + 86) * k, botY * k);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.beginPath();
          ctx.moveTo((x0 + 130) * k, botY * k); ctx.lineTo((x0 + 240) * k, topY * k); ctx.lineTo((x0 + 262) * k, topY * k); ctx.lineTo((x0 + 152) * k, botY * k);
          ctx.fill();
          ctx.restore();
          // 창틀(멀리언)
          rect(x0 - 6, topY - 6, 6, botY - topY + 12, p.frame);
          rect(x1, topY - 6, 6, botY - topY + 12, p.frame);
          rect(x0 - 6, topY - 6, w + 12, 6, p.frame);
          rect(x0 - 6, botY, w + 12, 6, p.frame);
        } else if (mode === 'rough') {
          rect(x0, topY, w, botY - topY, 'rgb(16,16,16)'); // 유리 = 매우 매끄러움
        } else if (mode === 'bump') {
          rect(x0, topY, w, botY - topY, 'rgb(140,140,140)');
        }
        // 블라인드 (일부 열)
        if (col === (rnd() < 0.5 ? 0 : 2) || (col === 1 && rnd() < 0.4)) {
          const bh = 60 + rnd() * 120;
          if (mode === 'albedo') {
            for (let y = topY + 8; y < topY + bh; y += 12) rect(x0 + 4, y, w - 8, 6, 'rgba(225,220,205,0.55)');
          } else if (mode === 'rough') {
            rect(x0, topY, w, bh, 'rgb(170,170,170)');
          }
        }
      }
      // 가로 트랜섬
      if (mode === 'albedo') { rect(16, 380, 992, 12, p.frame); }
      else if (mode === 'bump') { rect(16, 380, 992, 12, 'rgb(200,200,200)'); }
      // 멀리언 세로줄
      for (const mx of [0, 342, 678, 1008]) {
        if (mode === 'albedo') rect(mx, 0, 16, FH - 92, p.frame);
        else if (mode === 'bump') rect(mx, 0, 16, FH - 92, 'rgb(210,210,210)');
        else if (mode === 'rough') rect(mx, 0, 16, FH - 92, 'rgb(120,120,120)');
      }
      if (mode === 'albedo') rect(0, 0, S, 12, 'rgba(0,0,0,0.35)');

      // 발광: 불 켜진 창 (은은한 실내 조명)
      if (mode === 'emissive') {
        for (let col = 0; col < 3; col++) {
          if (!lit[col % 2] && col !== 1) continue;
          const x0 = [16, 350, 686][col] + 8, x1 = [342, 678, 1008][col] - 8;
          const g = ctx.createLinearGradient(0, topY * k, 0, botY * k);
          g.addColorStop(0, 'rgba(255,232,190,0.55)');
          g.addColorStop(0.5, 'rgba(255,196,120,0.28)');
          g.addColorStop(1, 'rgba(255,170,90,0.05)');
          ctx.fillStyle = g;
          ctx.fillRect(x0 * k, (topY + 120) * k, (x1 - x0) * k, (botY - topY - 140) * k);
          // 천장등 점
          ctx.fillStyle = 'rgba(255,240,210,0.9)';
          ctx.fillRect((x0 + 40) * k, (topY + 150) * k, 70 * k, 12 * k);
        }
      }
      return;
    }

    // ---- 일반 건물 (창 2짝) ----
    const winY = 122, winH = 432, winW = 400;
    const wins = [70, 552];
    for (let wi = 0; wi < 2; wi++) {
      const wx = wins[wi];
      const cx = wx + winW / 2;
      // 창틀
      if (mode === 'albedo') {
        rect(wx - 22, winY - 22, winW + 44, winH + 44, p.frame);
        // 상인방(돌/콘크리트) 하이라이트
        rect(wx - 28, winY - 34, winW + 56, 12, p.metal);
        // 유리
        const g = ctx.createLinearGradient(0, winY * k, 0, (winY + winH) * k);
        g.addColorStop(0, p.pane[0]);
        g.addColorStop(0.45, p.pane[1]);
        g.addColorStop(1, p.pane[2]);
        ctx.fillStyle = g;
        ctx.fillRect((wx + 6) * k, (winY + 6) * k, (winW - 12) * k, (winH - 12) * k);
        // 반사
        ctx.save();
        ctx.beginPath(); ctx.rect((wx + 6) * k, (winY + 6) * k, (winW - 12) * k, (winH - 12) * k); ctx.clip();
        ctx.fillStyle = 'rgba(190,225,250,0.16)';
        ctx.beginPath();
        ctx.moveTo((wx + 24) * k, (winY + winH) * k); ctx.lineTo((wx + 138) * k, winY * k); ctx.lineTo((wx + 186) * k, winY * k); ctx.lineTo((wx + 72) * k, (winY + winH) * k);
        ctx.fill();
        ctx.fillStyle = 'rgba(190,225,250,0.08)';
        ctx.beginPath();
        ctx.moveTo((wx + 132) * k, (winY + winH) * k); ctx.lineTo((wx + 246) * k, winY * k); ctx.lineTo((wx + 272) * k, winY * k); ctx.lineTo((wx + 158) * k, (winY + winH) * k);
        ctx.fill();
        ctx.restore();
        // 창 살 (세로 1 + 가로 1)
        rect(cx - 8, winY + 6, 16, winH - 12, p.frame);
        rect(wx + 6, winY + winH * 0.5 - 6, winW - 12, 12, p.frame);
        // 창턱
        rect(wx - 30, winY + winH + 14, winW + 60, 16, p.metal);
        // 블라인드 (일부 창)
        if (wi === 1 || lit[0]) {
          const bh = 70 + rnd() * 150;
          for (let y = winY + 12; y < winY + bh; y += 14) rect(wx + 10, y, winW - 20, 7, 'rgba(222,216,200,0.55)');
        }
        // 창 아래 오염 자국
        for (let i = 0; i < 5; i++) {
          const sx = wx + rnd() * winW;
          const g2 = ctx.createLinearGradient(0, (winY + winH) * k, 0, (winY + winH + 120) * k);
          g2.addColorStop(0, 'rgba(40,38,36,0.28)');
          g2.addColorStop(1, 'rgba(40,38,36,0)');
          ctx.fillStyle = g2;
          ctx.fillRect(sx * k, (winY + winH + 20) * k, (8 + rnd() * 18) * k, 110 * k);
        }
      } else if (mode === 'bump') {
        rect(wx - 22, winY - 22, winW + 44, winH + 44, 'rgb(210,210,210)');
        rect(wx + 6, winY + 6, winW - 12, winH - 12, 'rgb(140,140,140)');
        rect(cx - 8, winY + 6, 16, winH - 12, 'rgb(215,215,215)');
        rect(wx + 6, winY + winH * 0.5 - 6, winW - 12, 12, 'rgb(215,215,215)');
        rect(wx - 30, winY + winH + 14, winW + 60, 16, 'rgb(220,220,220)');
      } else if (mode === 'rough') {
        rect(wx - 22, winY - 22, winW + 44, winH + 44, 'rgb(120,120,120)');
        rect(wx + 6, winY + 6, winW - 12, winH - 12, 'rgb(14,14,14)'); // 유리 매끄러움
        rect(cx - 8, winY + 6, 16, winH - 12, 'rgb(120,120,120)');
        rect(wx + 6, winY + winH * 0.5 - 6, winW - 12, 12, 'rgb(120,120,120)');
        rect(wx - 30, winY + winH + 14, winW + 60, 16, 'rgb(90,90,90)');
      } else if (mode === 'emissive') {
        if (lit[wi]) {
          const g = ctx.createLinearGradient(0, (winY + 20) * k, 0, (winY + winH) * k);
          g.addColorStop(0, 'rgba(255,226,170,0.62)');
          g.addColorStop(0.55, 'rgba(255,190,110,0.3)');
          g.addColorStop(1, 'rgba(255,160,80,0.08)');
          ctx.fillStyle = g;
          ctx.fillRect((wx + 10) * k, (winY + 20) * k, (winW - 20) * k, (winH - 30) * k);
          ctx.fillStyle = 'rgba(255,240,205,0.9)';
          ctx.fillRect((wx + 60) * k, (winY + 50) * k, (winW - 120) * k, 14 * k);
        }
      }
    }

    // ---------- 1층 상가 발광 띠(간판 느낌, 은은한 빛) ----------
    if (mode === 'emissive') {
      ctx.fillStyle = 'rgba(255,214,150,0.16)';
      ctx.fillRect(0, (FH - 40) * k, S * k, 10 * k);
    }
    // 상단 띠
    if (mode === 'albedo') rect(0, 0, S, 12, 'rgba(0,0,0,0.32)');
  };

  drawFacade(A, 1, 'albedo');
  drawFacade(B, 0.5, 'bump');
  drawFacade(R, 0.5, 'rough');
  drawFacade(E, 0.5, 'emissive');

  // ---- 하단(지붕 / 바닥면) — 알베도·범프·러프니스·에미시브 공통 영역 ----
  const drawBottom = (ctx, k, mode) => {
    const y0 = FH, hh = S - FH;
    ctx.fillStyle = mode === 'albedo' ? '#44474c' : (mode === 'bump' ? 'rgb(128,128,128)' : (mode === 'rough' ? 'rgb(215,215,215)' : '#000'));
    ctx.fillRect(0, y0 * k, S * k, hh * k);
    if (mode === 'albedo') {
      ctx.fillStyle = '#6d7076';
      ctx.fillRect(0, y0 * k, (S / 2) * k, hh * k);
      // 지붕 자갈 질감
      for (let i = 0; i < 900; i++) {
        ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.12)';
        ctx.fillRect(Math.random() * 512 * k, y0 * k + Math.random() * hh * k, 2 * k + 1, 2 * k + 1);
      }
      ctx.fillStyle = 'rgba(30,32,36,0.85)';
      ctx.fillRect(0, y0 * k, (S / 2) * k, 6 * k);
      ctx.fillStyle = '#26292d';
      ctx.fillRect((S / 2) * k, y0 * k, (S / 2) * k, hh * k);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect((S / 2) * k, y0 * k, (S / 2) * k, 6 * k);
    } else if (mode === 'bump') {
      ctx.fillStyle = 'rgb(150,150,150)';
      ctx.fillRect(0, y0 * k, (S / 2) * k, hh * k);
      ctx.fillStyle = 'rgb(120,120,120)';
      ctx.fillRect((S / 2) * k, y0 * k, (S / 2) * k, hh * k);
    } else if (mode === 'rough') {
      ctx.fillStyle = 'rgb(235,235,235)';
      ctx.fillRect(0, y0 * k, (S / 2) * k, hh * k);
      ctx.fillStyle = 'rgb(200,200,200)';
      ctx.fillRect((S / 2) * k, y0 * k, (S / 2) * k, hh * k);
    }
  };
  drawBottom(A, 1, 'albedo');
  drawBottom(B, 0.5, 'bump');
  drawBottom(R, 0.5, 'rough');
  drawBottom(E, 0.5, 'emissive');

  return { albedo, bump, rough, emis };
}

/** 1층 상가/간판 아틀라스 (1024×1024, 2열 × 8행 = 16종) — 알베도 + 발광 */
function createStorefrontAtlas() {
  const W = 1024, H = 1024, CW = 512, CH = 128;
  const alb = makeCanvas(W, H), emi = makeCanvas(W, H);
  const a = alb.getContext('2d'), e = emi.getContext('2d');
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);

  const shops = [
    { name: '라멘', sub: 'RAMEN', bg: '#8c1d1d', fg: '#ffe9b8', band: '#ffd27a' },
    { name: '편의점 24', sub: '24H', bg: '#0e5a3a', fg: '#ffffff', band: '#b8ffd9' },
    { name: '카페', sub: 'COFFEE', bg: '#3a2a1c', fg: '#ffe2b8', band: '#ffbf70' },
    { name: '약국', sub: 'PHARMACY', bg: '#0f4a78', fg: '#ffffff', band: '#8fe3ff' },
    { name: '치킨', sub: 'CHICKEN', bg: '#8a3a08', fg: '#fff2c8', band: '#ffb14a' },
    { name: '서점', sub: 'BOOKS', bg: '#2c3e50', fg: '#ffe9c8', band: '#bfd8ef' },
    { name: '노래방', sub: 'KARAOKE', bg: '#4a1d6e', fg: '#ffd6ff', band: '#e08cff' },
    { name: '분식', sub: 'SNACK', bg: '#a12424', fg: '#fff1d0', band: '#ffce7a' },
    { name: '카페', sub: 'BAKERY', bg: '#5a3a22', fg: '#fff0d6', band: '#ffcf90' },
    { name: '편의점', sub: 'MART', bg: '#146b46', fg: '#ffffff', band: '#a8ffd8' },
    { name: 'PC방', sub: 'PC CAFE', bg: '#14204a', fg: '#9fe3ff', band: '#5ab8ff' },
    { name: '한식', sub: 'DINING', bg: '#6b2016', fg: '#ffe6c2', band: '#ffb07a' },
    { name: '플라워', sub: 'FLOWER', bg: '#1f4a2e', fg: '#ffe1f0', band: '#ffb8dc' },
    { name: '안경', sub: 'OPTICAL', bg: '#1c3b57', fg: '#e8f6ff', band: '#9fdcff' },
    { name: '디저트', sub: 'DESSERT', bg: '#5c2a4a', fg: '#ffe1ee', band: '#ffa8cf' },
    { name: 'GS25', sub: 'STORE', bg: '#0f5f8f', fg: '#ffffff', band: '#8fe9ff' }
  ];

  for (let i = 0; i < 16; i++) {
    const col = i % 2, row = Math.floor(i / 2);
    const x0 = col * CW, y0 = row * CH;
    const s = shops[i];
    // ----- 알베도 -----
    // 배경 (상가 외벽)
    a.fillStyle = '#1b1c20';
    a.fillRect(x0, y0, CW, CH);
    // 상단 간판 띠
    a.fillStyle = s.bg;
    a.fillRect(x0 + 4, y0 + 4, CW - 8, 40);
    a.strokeStyle = s.band; a.lineWidth = 3;
    a.strokeRect(x0 + 6, y0 + 6, CW - 12, 36);
    a.fillStyle = s.fg;
    a.textAlign = 'center'; a.textBaseline = 'middle';
    a.font = '900 30px -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
    a.fillText(s.name, x0 + CW / 2 - 40, y0 + 25);
    a.font = '700 14px -apple-system, "Apple SD Gothic Neo", sans-serif';
    a.fillStyle = 'rgba(255,255,255,0.68)';
    a.fillText(s.sub, x0 + CW - 74, y0 + 26);
    // 차양 줄무늬
    for (let k = 0; k < 16; k++) {
      a.fillStyle = k % 2 ? s.bg : '#ece6da';
      a.fillRect(x0 + 4 + k * (CW - 8) / 16, y0 + 44, (CW - 8) / 16 + 1, 12);
    }
    // 쇼윈도 (따뜻한 실내 불빛 + 진열 실루엣)
    const g = a.createLinearGradient(0, y0 + 56, 0, y0 + CH - 4);
    g.addColorStop(0, '#ffe2aa');
    g.addColorStop(0.5, '#d9a25a');
    g.addColorStop(1, '#6b4a2a');
    a.fillStyle = g;
    a.fillRect(x0 + 6, y0 + 58, CW - 12, CH - 62);
    // 문
    a.fillStyle = 'rgba(20,18,16,0.82)';
    a.fillRect(x0 + CW * 0.62, y0 + 60, CW * 0.2, CH - 64);
    a.fillStyle = 'rgba(255,220,160,0.5)';
    a.fillRect(x0 + CW * 0.62 + 8, y0 + 68, CW * 0.2 - 16, CH - 84);
    // 진열대 실루엣
    a.fillStyle = 'rgba(40,26,14,0.55)';
    for (let k = 0; k < 5; k++) {
      a.fillRect(x0 + 16 + k * 52, y0 + 92, 38, 30);
    }
    // 창틀
    a.strokeStyle = '#23262b'; a.lineWidth = 4;
    a.strokeRect(x0 + 6, y0 + 58, CW - 12, CH - 62);
    for (let k = 1; k < 4; k++) {
      a.beginPath(); a.moveTo(x0 + 6 + k * (CW - 12) / 4, y0 + 58); a.lineTo(x0 + 6 + k * (CW - 12) / 4, y0 + CH - 4); a.stroke();
    }
    // 하단 받침
    a.fillStyle = '#141519';
    a.fillRect(x0, y0 + CH - 4, CW, 4);

    // ----- 발광 -----
    // 간판 글자/테두리 발광
    e.fillStyle = s.bg;
    e.fillRect(x0 + 4, y0 + 4, CW - 8, 40);
    e.strokeStyle = s.band; e.lineWidth = 4;
    e.strokeRect(x0 + 6, y0 + 6, CW - 12, 36);
    e.fillStyle = s.fg;
    e.textAlign = 'center'; e.textBaseline = 'middle';
    e.font = '900 30px -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
    e.fillText(s.name, x0 + CW / 2 - 40, y0 + 25);
    e.font = '700 14px -apple-system, "Apple SD Gothic Neo", sans-serif';
    e.fillStyle = 'rgba(255,255,255,0.75)';
    e.fillText(s.sub, x0 + CW - 74, y0 + 26);
    // 쇼윈도 불빛 (따뜻하게)
    const ge = e.createLinearGradient(0, y0 + 58, 0, y0 + CH - 4);
    ge.addColorStop(0, 'rgba(255,214,150,0.85)');
    ge.addColorStop(0.5, 'rgba(230,160,80,0.55)');
    ge.addColorStop(1, 'rgba(120,70,30,0.18)');
    e.fillStyle = ge;
    e.fillRect(x0 + 8, y0 + 60, CW * 0.6 - 12, CH - 66);
    e.fillStyle = 'rgba(255,230,180,0.55)';
    e.fillRect(x0 + CW * 0.64, y0 + 68, CW * 0.16, CH - 84);
    // 진열대 어두운 실루엣은 발광 제외
    e.fillStyle = '#000';
    for (let k = 0; k < 5; k++) e.fillRect(x0 + 16 + k * 52, y0 + 92, 38, 30);
    e.fillStyle = '#000';
    e.fillRect(x0 + CW * 0.62, y0 + 60, 6, CH - 64);
  }
  return { albedo: alb, emissive: emi };
}

/* ------------------------- v3 실사풍: 알파 잎 클러스터 텍스처 (겹친 나뭇잎 카드용) ------------------------- */
function createLeafClusterCanvas() {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  // 가는 가지
  ctx.strokeStyle = 'rgba(58,42,28,0.85)';
  ctx.lineWidth = 3;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    ctx.beginPath();
    ctx.moveTo(S / 2, S / 2);
    ctx.quadraticCurveTo(S / 2 + Math.cos(a) * 52, S / 2 + Math.sin(a) * 52, S / 2 + Math.cos(a + 0.3) * 96, S / 2 + Math.sin(a + 0.3) * 96);
    ctx.stroke();
  }
  // 잎사귀 다수 (겹쳐 그려 소프트 알파 클러스터)
  for (let i = 0; i < 190; i++) {
    const ang = Math.random() * Math.PI * 2;
    const rad = Math.pow(Math.random(), 0.62) * 106;
    const x = S / 2 + Math.cos(ang) * rad, y = S / 2 + Math.sin(ang) * rad;
    const len = 12 + Math.random() * 13, wid = len * (0.42 + Math.random() * 0.2);
    const rot = Math.random() * Math.PI * 2;
    const hue = 86 + Math.random() * 44;
    const sat = 34 + Math.random() * 26;
    const lit = 24 + Math.random() * 26 + (rad < 60 ? 4 : 0);
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot);
    ctx.fillStyle = `hsla(${hue}, ${sat}%, ${lit}%, 0.96)`;
    ctx.beginPath();
    ctx.moveTo(-len / 2, 0);
    ctx.quadraticCurveTo(0, -wid, len / 2, 0);
    ctx.quadraticCurveTo(0, wid, -len / 2, 0);
    ctx.fill();
    ctx.strokeStyle = `hsla(${hue}, ${sat}%, ${Math.min(70, lit + 16)}%, 0.5)`;
    ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(-len / 2, 0); ctx.lineTo(len / 2, 0); ctx.stroke();
    ctx.restore();
  }
  return c;
}

/* ------------------------- v3: 가로등 헤일로 스프라이트 ------------------------- */
function createGlowSpriteCanvas() {
  const S = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,244,220,1)');
  g.addColorStop(0.25, 'rgba(255,214,150,0.75)');
  g.addColorStop(0.6, 'rgba(255,170,90,0.22)');
  g.addColorStop(1, 'rgba(255,150,80,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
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
    this.neonMats = [];
    this.lampHaloMat = null;
    this.puddleMat = null;
    this._lighting = null;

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

  /* ------------------------- 텍스처 생성 (PBR) ------------------------- */
  _createTextures() {
    const mk = (canvas, rx = 1, ry = 1, srgb = true) => {
      const t = new THREE.CanvasTexture(canvas);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = this.aniso;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.needsUpdate = true;
      return t;
    };
    const asphaltP = createAsphaltPBR();
    const pavementP = createPavementPBR();
    const parkPathP = createPavementPBR();
    const shopAtlas = createStorefrontAtlas();
    const neonDefs = [
      { t: 'SHIBUYA', fg: '#7fe3ff', border: '#3ab6ff', bg: '#08101c' },
      { t: '노래방', fg: '#ff8ad8', border: '#ff4fb0', bg: '#16081a' },
      { t: '이자카야', fg: '#ffd27a', border: '#ff9a3c', bg: '#1a0f08' },
      { t: '라멘', fg: '#ffe86a', border: '#ffb13a', bg: '#1a1206' },
      { t: 'CAFE 24H', fg: '#a8ffcf', border: '#3ce0a0', bg: '#06160f' },
      { t: '게임장', fg: '#ff9a7a', border: '#ff4b3c', bg: '#1c0808' }
    ];
    const tex = {
      asphalt: mk(asphaltP.albedo, 1 / 9, 1 / 9),
      asphaltBump: mk(asphaltP.bump, 1 / 9, 1 / 9, false),
      asphaltRough: mk(asphaltP.rough, 1 / 9, 1 / 9, false),
      grass: mk(createGrassCanvas(), 1 / 4.5, 1 / 4.5),
      pavement: mk(pavementP.albedo, 12, 12),
      pavementBump: mk(pavementP.bump, 12, 12, false),
      pavementRough: mk(pavementP.rough, 12, 12, false),
      parkPath: mk(parkPathP.albedo, 1 / 1.6, 1 / 1.6),
      parkPathBump: mk(parkPathP.bump, 1 / 1.6, 1 / 1.6, false),
      parkPathRough: mk(parkPathP.rough, 1 / 1.6, 1 / 1.6, false),
      marble: mk(createMarbleCanvas(), 1, 1),
      underTile: mk(createUndergroundTileCanvas(), 1 / 2.4, 1 / 2.4),
      storefront: mk(shopAtlas.albedo, 1, 1),
      storefrontEmis: mk(shopAtlas.emissive, 1, 1),
      leafCluster: mk(createLeafClusterCanvas(), 1, 1),
      neon: neonDefs.map((d) => mk(createSignCanvas(d.t, { w: 512, h: 128, bg: d.bg, fg: d.fg, border: d.border }), 1, 1)),
      facade: {},
      signB4: mk(createSignCanvas('B4 지하 대피소', { bg: '#0a1420', fg: '#8fe9ff', border: '#2f9fd8', sub: 'UNDERGROUND SHELTER' }), 1, 1),
      signStairs: mk(createSignCanvas('B4 ↓', { w: 256, h: 128, bg: '#0a1420', fg: '#8fe9ff', border: '#2f9fd8' }), 1, 1),
      signLobby: mk(createSignCanvas('LOBBY', { w: 512, h: 128, bg: '#141a24', fg: '#ffe7b8', border: '#c9a25c', sub: 'Jujutsu Tower' }), 1, 1),
      signElevator: mk(createSignCanvas('ELEVATOR', { w: 256, h: 64, bg: '#1a1f27', fg: '#d8d2c2', border: null }), 1, 1)
    };
    for (const s of ['glass', 'concrete', 'brick', 'residential']) {
      const pbr = createFacadePBR(s);
      tex.facade[s] = {
        albedo: mk(pbr.albedo, 1, 1, true),
        bump: mk(pbr.bump, 1, 1, false),
        rough: mk(pbr.rough, 1, 1, false),
        emis: mk(pbr.emis, 1, 1, true)
      };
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

  /* ------------------------- 머티리얼 (PBR) ------------------------- */
  _buildMaterials() {
    const M = THREE.MeshStandardMaterial;
    const cellMat = (style, opts) => {
      const f = this.tex.facade[style];
      return new M({
        map: f.albedo,
        bumpMap: f.bump,
        bumpScale: opts.bump ?? 0.7,
        roughnessMap: f.rough,
        roughness: 1.0,
        metalness: opts.metal,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: f.emis,
        emissiveIntensity: opts.emissive ?? 0.8
      });
    };
    this.mats = {
      cells: {
        glass: cellMat('glass', { metal: 0.36, bump: 0.35, emissive: 0.72 }),
        concrete: cellMat('concrete', { metal: 0.04, bump: 0.8, emissive: 0.85 }),
        brick: cellMat('brick', { metal: 0.02, bump: 1.0, emissive: 0.85 }),
        residential: cellMat('residential', { metal: 0.03, bump: 0.75, emissive: 0.8 })
      },
      storefront: new M({
        map: this.tex.storefront,
        emissiveMap: this.tex.storefrontEmis,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 1.55,
        roughness: 0.5,
        metalness: 0.06
      }),
      ground: new M({
        map: this.tex.asphalt, bumpMap: this.tex.asphaltBump, bumpScale: 0.45,
        roughnessMap: this.tex.asphaltRough, roughness: 1.0, metalness: 0.08
      }),
      grass: new M({ map: this.tex.grass, roughness: 1.0, metalness: 0.0 }),
      pavement: new M({
        map: this.tex.pavement, bumpMap: this.tex.pavementBump, bumpScale: 0.5,
        roughnessMap: this.tex.pavementRough, roughness: 1.0, metalness: 0.03
      }),
      parkPath: new M({
        map: this.tex.parkPath, bumpMap: this.tex.parkPathBump, bumpScale: 0.5,
        roughnessMap: this.tex.parkPathRough, roughness: 1.0, metalness: 0.03
      }),
      roadLine: new M({ color: 0xe9ebee, roughness: 0.55, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
      roadYellow: new M({ color: 0xd9b23a, roughness: 0.55, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
      sidewalk: null,
      curb: new M({ color: 0xb9bcc0, roughness: 0.8, metalness: 0.02 }),
      manhole: new M({ color: 0x26292e, roughness: 0.35, metalness: 0.75 }),
      roofConcrete: new M({ color: 0x7d8187, roughness: 0.9, metalness: 0.03 }),
      roofMetal: new M({ color: 0x3a3f46, roughness: 0.45, metalness: 0.65 }),
      roofUnit: new M({ color: 0xb8bdc4, roughness: 0.5, metalness: 0.45 }),
      roofFan: new M({ color: 0x1c1f24, roughness: 0.6, metalness: 0.5 }),
      roofTank: new M({ color: 0x8f99a3, roughness: 0.4, metalness: 0.7 }),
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
      signElevator: new M({ map: this.tex.signElevator, roughness: 0.6 }),
      /* ---- v3 실사풍 머티리얼 ---- */
      leafCluster: new M({ map: this.tex.leafCluster, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 }),
      mullion: new M({ color: 0x2b3038, roughness: 0.3, metalness: 0.88 }),
      spandrel: new M({ color: 0x3d444d, roughness: 0.45, metalness: 0.6 }),
      balconySlab: new M({ color: 0xb9bcc2, roughness: 0.85, metalness: 0.03 }),
      railing: new M({ color: 0x1f242b, roughness: 0.4, metalness: 0.75 }),
      canopy: new M({ color: 0x20252d, roughness: 0.4, metalness: 0.7 }),
      awning: new M({ color: 0xffffff, roughness: 0.78, metalness: 0.02 }),
      crown: new M({ color: 0x30363f, roughness: 0.38, metalness: 0.72 }),
      trafficPole: new M({ color: 0x23272d, roughness: 0.5, metalness: 0.7 }),
      trafficLamp: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
      guardrail: new M({ color: 0x9aa2ab, roughness: 0.32, metalness: 0.82 }),
      busGlass: new M({ color: 0x9fd6e8, roughness: 0.08, metalness: 0.6, transparent: true, opacity: 0.42 }),
      puddle: new M({ color: 0x0a0f18, roughness: 0.04, metalness: 0.92, transparent: true, opacity: 0.55, envMapIntensity: 1.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
    };
    this.mats.sidewalk = new M({
      map: this.tex.pavement, bumpMap: this.tex.pavementBump, bumpScale: 0.5,
      roughnessMap: this.tex.pavementRough, roughness: 1.0, metalness: 0.03
    });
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
    this.neonMats = [];
    this.lampHaloMat = null;
    this.puddleMat = null;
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
    this._buildRoadDetails();
    this._buildPuddles();
    this._buildStreetFurniture();
    this._buildCellMeshes();
    this._buildStorefronts();
    this._buildRooftops();
    this._buildArchDetails();
    this._buildLobby();
    this._buildUnderground();
    this._buildLamps();
    this._buildTreesAndBenches();
    this._buildCars();
    this._registerStaticColliders();
    if (this._lighting) this.applyLighting(this._lighting);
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

  /* ------------------------- 도로 디테일 (맨홀 · 연석) ------------------------- */
  _buildRoadDetails() {
    const roadCenters = [];
    for (let i = -3; i <= 2; i++) roadCenters.push(i * STEP + STEP / 2);

    // ---- 맨홀 뚜껑 + 테두리 ----
    const holes = [];
    const rng = mulberry32(9091);
    for (const c of roadCenters) {
      for (let t = -110; t <= 110; t += 34) {
        if (roadCenters.some((c2) => Math.abs(t - c2) < 11)) continue;
        if (rng() < 0.55) holes.push([c + (rng() - 0.5) * 5.5, t]);
        if (rng() < 0.55) holes.push([t, c + (rng() - 0.5) * 5.5]);
      }
    }
    const mhGeo = new THREE.CircleGeometry(0.62, 24);
    mhGeo.rotateX(-Math.PI / 2);
    const mh = new THREE.InstancedMesh(mhGeo, this.mats.manhole, holes.length);
    holes.forEach(([x, z], i) => {
      _pos.set(x, 0.035, z); _scl.set(1, 1, 1); _q.identity();
      _m4.compose(_pos, _q, _scl); mh.setMatrixAt(i, _m4);
    });
    mh.instanceMatrix.needsUpdate = true;
    mh.receiveShadow = true;
    mh.frustumCulled = false;
    this.group.add(mh);
    const mhRingGeo = new THREE.RingGeometry(0.62, 0.74, 24);
    mhRingGeo.rotateX(-Math.PI / 2);
    const mhRing = new THREE.InstancedMesh(mhRingGeo, this.mats.darkMetal, holes.length);
    holes.forEach(([x, z], i) => {
      _pos.set(x, 0.04, z); _scl.set(1, 1, 1); _q.identity();
      _m4.compose(_pos, _q, _scl); mhRing.setMatrixAt(i, _m4);
    });
    mhRing.instanceMatrix.needsUpdate = true;
    mhRing.frustumCulled = false;
    this.group.add(mhRing);

    // ---- 연석 (블록 가장자리) ----
    const curbs = [];
    const half = BLOCK / 2;
    for (let bi = -GRID; bi <= GRID; bi++) {
      for (let bj = -GRID; bj <= GRID; bj++) {
        const cx = bi * STEP, cz = bj * STEP;
        for (const s of [-1, 1]) {
          curbs.push({ x: cx, z: cz + s * half, sx: BLOCK + 0.5, sz: 0.34 });
          curbs.push({ x: cx + s * half, z: cz, sx: 0.34, sz: BLOCK + 0.5 });
        }
      }
    }
    const curbGeo = new THREE.BoxGeometry(1, 1, 1);
    const curbMesh = new THREE.InstancedMesh(curbGeo, this.mats.curb, curbs.length);
    curbs.forEach((c, i) => {
      _pos.set(c.x, 0.075, c.z); _scl.set(c.sx, 0.15, c.sz); _q.identity();
      _m4.compose(_pos, _q, _scl); curbMesh.setMatrixAt(i, _m4);
    });
    curbMesh.instanceMatrix.needsUpdate = true;
    curbMesh.receiveShadow = true;
    curbMesh.frustumCulled = false;
    this.group.add(curbMesh);
  }

  /* ------------------------- 1층 상가 · 간판 · 불빛 (병합 메시 1개) ------------------------- */
  _buildStorefronts() {
    const positions = [], normals = [], uvs = [], indices = [];
    const rng = mulberry32(552211);
    const y0 = 0.12, y1 = 3.45;
    const COLS = 2, ROWS = 8;
    let vi = 0;
    const pushQuad = (quad, n) => {
      const idx = Math.floor(rng() * (COLS * ROWS));
      const col = idx % COLS, row = Math.floor(idx / COLS);
      const pad = 0.004;
      const u0 = col / COLS + pad, u1 = (col + 1) / COLS - pad;
      const v1 = 1 - row / ROWS - pad, v0 = 1 - (row + 1) / ROWS + pad;
      const uvq = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
      for (let k = 0; k < 4; k++) {
        positions.push(quad[k][0], quad[k][1], quad[k][2]);
        normals.push(n[0], n[1], n[2]);
        uvs.push(uvq[k][0], uvq[k][1]);
      }
      indices.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
      vi += 4;
    };
    for (const b of this.buildings) {
      if (b.isLobby) continue;
      const x0 = b.cx - b.w / 2, x1 = b.cx + b.w / 2, z0 = b.cz - b.d / 2, z1 = b.cz + b.d / 2;
      const o = 0.07;
      pushQuad([[x0 + 0.5, y0, z1 + o], [x1 - 0.5, y0, z1 + o], [x1 - 0.5, y1, z1 + o], [x0 + 0.5, y1, z1 + o]], [0, 0, 1]);
      pushQuad([[x1 - 0.5, y0, z0 - o], [x0 + 0.5, y0, z0 - o], [x0 + 0.5, y1, z0 - o], [x1 - 0.5, y1, z0 - o]], [0, 0, -1]);
      pushQuad([[x1 + o, y0, z1 - 0.5], [x1 + o, y0, z0 + 0.5], [x1 + o, y1, z0 + 0.5], [x1 + o, y1, z1 - 0.5]], [1, 0, 0]);
      pushQuad([[x0 - o, y0, z0 + 0.5], [x0 - o, y0, z1 - 0.5], [x0 - o, y1, z1 - 0.5], [x0 - o, y1, z0 + 0.5]], [-1, 0, 0]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, this.mats.storefront);
    mesh.name = 'storefronts';
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  /* ------------------------- 옥상 디테일 (난간 · 실외기 · 안테나 · 물탱크) ------------------------- */
  _buildRooftops() {
    const rng = mulberry32(88123);
    const parapets = [], units = [], fans = [], tanks = [], antennas = [], bars = [], stairBoxes = [];
    for (const b of this.buildings) {
      const topY = b.floors * CELL_H;
      const x0 = b.cx - b.w / 2, x1 = b.cx + b.w / 2, z0 = b.cz - b.d / 2, z1 = b.cz + b.d / 2;
      const ph = 0.75, pt = 0.28, py = topY + ph / 2;
      parapets.push({ x: b.cx, z: z1 - pt / 2, sx: b.w, sz: pt, y: py });
      parapets.push({ x: b.cx, z: z0 + pt / 2, sx: b.w, sz: pt, y: py });
      parapets.push({ x: x0 + pt / 2, z: b.cz, sx: pt, sz: b.d, y: py });
      parapets.push({ x: x1 - pt / 2, z: b.cz, sx: pt, sz: b.d, y: py });

      const nAc = 1 + Math.floor(rng() * 3);
      for (let i = 0; i < nAc; i++) {
        const ax = b.cx + (rng() - 0.5) * Math.max(1, b.w - 4);
        const az = b.cz + (rng() - 0.5) * Math.max(1, b.d - 4);
        const ry = rng() < 0.5 ? 0 : Math.PI / 2;
        units.push({ x: ax, y: topY + 0.55, z: az, ry });
        fans.push({ x: ax, y: topY + 1.12, z: az });
      }
      if (rng() < 0.34 && b.w >= 12) {
        const tx = b.cx + (rng() - 0.5) * Math.max(1, b.w - 5);
        const tz = b.cz + (rng() - 0.5) * Math.max(1, b.d - 5);
        tanks.push({ x: tx, y: topY + 1.15, z: tz });
      }
      const nAnt = 1 + (rng() < 0.4 ? 1 : 0);
      for (let i = 0; i < nAnt; i++) {
        const ax = b.cx + (rng() - 0.5) * Math.max(1, b.w - 2);
        const az = b.cz + (rng() - 0.5) * Math.max(1, b.d - 2);
        const h = 2.6 + rng() * 2.4;
        antennas.push({ x: ax, y: topY + h / 2, z: az, h });
        bars.push({ x: ax, y: topY + h - 0.5, z: az, ry: rng() * Math.PI });
      }
      if (rng() < 0.45) {
        const sx2 = b.cx + (rng() - 0.5) * Math.max(1, b.w - 4.5);
        const sz2 = b.cz + (rng() - 0.5) * Math.max(1, b.d - 4.5);
        stairBoxes.push({ x: sx2, y: topY + 1.1, z: sz2 });
      }
    }
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const mkInst = (geo, mat, arr, fn, cast = true) => {
      if (!arr.length) return null;
      const m = new THREE.InstancedMesh(geo, mat, arr.length);
      arr.forEach((it, i) => {
        _q.identity(); _scl.set(1, 1, 1); _pos.set(0, 0, 0);
        fn(it, i);
        _m4.compose(_pos, _q, _scl);
        m.setMatrixAt(i, _m4);
      });
      m.instanceMatrix.needsUpdate = true;
      m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    mkInst(boxGeo, this.mats.roofConcrete, parapets, (p) => {
      _pos.set(p.x, p.y, p.z); _scl.set(p.sx, 0.75, p.sz);
    });
    mkInst(boxGeo, this.mats.roofUnit, units, (u) => {
      _q.setFromEuler(_eul.set(0, u.ry, 0));
      _pos.set(u.x, u.y, u.z); _scl.set(1.7, 1.1, 1.1);
    });
    const fanGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.08, 14);
    mkInst(fanGeo, this.mats.roofFan, fans, (f) => {
      _pos.set(f.x, f.y, f.z); _scl.set(1, 1, 1);
    }, false);
    const tankGeo = new THREE.CylinderGeometry(1.15, 1.25, 2.3, 16);
    mkInst(tankGeo, this.mats.roofTank, tanks, (t) => {
      _pos.set(t.x, t.y, t.z); _scl.set(1, 1, 1);
    });
    const antGeo = new THREE.CylinderGeometry(0.045, 0.065, 1, 6);
    mkInst(antGeo, this.mats.roofMetal, antennas, (a) => {
      _pos.set(a.x, a.y, a.z); _scl.set(1, a.h, 1);
    });
    mkInst(boxGeo, this.mats.roofMetal, bars, (b) => {
      _q.setFromEuler(_eul.set(0, b.ry, 0));
      _pos.set(b.x, b.y, b.z); _scl.set(1.5, 0.07, 0.07);
    }, false);
    mkInst(boxGeo, this.mats.roofConcrete, stairBoxes, (s) => {
      _pos.set(s.x, s.y, s.z); _scl.set(2.6, 2.2, 2.6);
    });
  }

  /* ------------------------- v3 실사풍: 커튼월 멀리언·스팬드럴·발코니·크라운·캐노피·어닝·네온 ------------------------- */
  _buildArchDetails() {
    const rng = mulberry32(3301);
    const fins = [];       // 세로 멀리언(금속 핀)
    const bands = [];      // 가로 스팬드럴(층별 돌출 띠)
    const slabs = [];      // 발코니/테라스 슬래브
    const rails = [];      // 발코니 난간
    const canopies = [];   // 1층 쇼윈도 캐노피
    const awnings = [];    // 어닝(차양)
    const crowns = [];     // 고층 세트백 크라운
    const signs = [];      // 네온 간판

    for (const b of this.buildings) {
      const sf = b.startFloor ?? 0;
      const y0 = sf * CELL_H;
      const y1 = b.floors * CELL_H;
      const H = Math.max(CELL_H, y1 - y0);
      const x0 = b.cx - b.w / 2, x1 = b.cx + b.w / 2, z0 = b.cz - b.d / 2, z1 = b.cz + b.d / 2;
      const cols = Math.round(b.w / CELL_W), rows = Math.round(b.d / CELL_D);
      const yc = y0 + H / 2;

      // ① 세로 멀리언 — 모서리 + 열/행 경계마다 돌출 금속 핀
      for (let i = 0; i <= cols; i++) {
        const x = x0 + (i / cols) * b.w;
        fins.push({ x, y: yc, z: z1 + 0.12, sx: 0.18, sy: H, sz: 0.26 });
        fins.push({ x, y: yc, z: z0 - 0.12, sx: 0.18, sy: H, sz: 0.26 });
      }
      for (let j = 0; j <= rows; j++) {
        const z = z0 + (j / rows) * b.d;
        fins.push({ x: x1 + 0.12, y: yc, z, sx: 0.26, sy: H, sz: 0.18 });
        fins.push({ x: x0 - 0.12, y: yc, z, sx: 0.26, sy: H, sz: 0.18 });
      }
      // ② 층별 가로 스팬드럴 밴드
      for (let k = 1; k <= b.floors - sf; k++) {
        const y = y0 + k * CELL_H;
        bands.push({ x: b.cx, y, z: z1 + 0.1, sx: b.w + 0.3, sy: 0.16, sz: 0.24 });
        bands.push({ x: b.cx, y, z: z0 - 0.1, sx: b.w + 0.3, sy: 0.16, sz: 0.24 });
        bands.push({ x: x1 + 0.1, y, z: b.cz, sx: 0.24, sy: 0.16, sz: b.d + 0.3 });
        bands.push({ x: x0 - 0.1, y, z: b.cz, sx: 0.24, sy: 0.16, sz: b.d + 0.3 });
      }
      // ③ 발코니/테라스 (주거·벽돌 건물, 3층마다 일부)
      if ((b.style === 'residential' || b.style === 'brick') && b.floors >= 4) {
        for (let k = 2; k < b.floors; k += 3) {
          const y = y0 + k * CELL_H + 0.1;
          const faces = [
            { x: b.cx, z: z1 + 0.55, sx: b.w - 1.5, sz: 1.1, side: 'z+' },
            { x: b.cx, z: z0 - 0.55, sx: b.w - 1.5, sz: 1.1, side: 'z-' },
            { x: x1 + 0.55, z: b.cz, sx: 1.1, sz: b.d - 1.5, side: 'x+' },
            { x: x0 - 0.55, z: b.cz, sx: 1.1, sz: b.d - 1.5, side: 'x-' }
          ];
          for (const fc of faces) {
            if (rng() < 0.35) continue;
            slabs.push({ x: fc.x, y, z: fc.z, sx: fc.sx, sy: 0.12, sz: fc.sz });
            const rx = fc.x + (fc.side === 'x+' ? 0.5 : fc.side === 'x-' ? -0.5 : 0);
            const rz = fc.z + (fc.side === 'z+' ? 0.5 : fc.side === 'z-' ? -0.5 : 0);
            if (fc.side === 'z+' || fc.side === 'z-') rails.push({ x: rx, y: y + 0.42, z: rz, sx: fc.sx, sy: 0.75, sz: 0.07 });
            else rails.push({ x: rx, y: y + 0.42, z: rz, sx: 0.07, sy: 0.75, sz: fc.sz });
          }
        }
      }
      // ④ 고층 유리 타워 세트백 크라운 (꼭대기 후퇴 구조물)
      if (b.style === 'glass' && b.floors >= 9) {
        crowns.push({ x: b.cx, y: y1 + 1.3, z: b.cz, sx: b.w * 0.6, sy: 2.6, sz: b.d * 0.6 });
        crowns.push({ x: b.cx, y: y1 + 2.9, z: b.cz, sx: b.w * 0.34, sy: 0.7, sz: b.d * 0.34 });
      }
      // ⑤ 1층 캐노피·어닝 + ⑥ 네온 간판 (로비 타워 제외 — 로비는 자체 디테일)
      if (!b.isLobby) {
        const faces = [
          { x: b.cx, z: z1, len: b.w, ry: 0 },
          { x: b.cx, z: z0, len: b.w, ry: Math.PI },
          { x: x1, z: b.cz, len: b.d, ry: Math.PI / 2 },
          { x: x0, z: b.cz, len: b.d, ry: -Math.PI / 2 }
        ];
        for (const fc of faces) {
          const nx = Math.sin(fc.ry), nz = Math.cos(fc.ry);
          const tx = Math.cos(fc.ry), tz = -Math.sin(fc.ry);
          if (rng() < 0.8) canopies.push({ x: fc.x + nx * 0.72, y: 3.62, z: fc.z + nz * 0.72, ry: fc.ry, sx: fc.len - 1.2, sy: 0.14, sz: 1.5 });
          if (rng() < 0.62) awnings.push({ x: fc.x + nx * 0.95, y: 3.3, z: fc.z + nz * 0.95, ry: fc.ry, sx: fc.len - 2.4, sy: 0.1, sz: 1.6 });
          if (rng() < 0.74) {
            const off = (rng() - 0.5) * Math.max(1, fc.len - 5);
            signs.push({
              x: fc.x + nx * 0.42 + tx * off, y: 4.35 + rng() * 0.5, z: fc.z + nz * 0.42 + tz * off,
              ry: fc.ry, type: Math.floor(rng() * 6), len: Math.min(fc.len - 1.2, 3.6)
            });
          }
        }
      }
    }

    const box = new THREE.BoxGeometry(1, 1, 1);
    const mkInst = (mat, arr, fn, cast = false) => {
      if (!arr.length) return null;
      const m = new THREE.InstancedMesh(box, mat, arr.length);
      arr.forEach((it, i) => {
        _q.identity(); _scl.set(1, 1, 1); _pos.set(0, 0, 0);
        fn(it, i);
        _m4.compose(_pos, _q, _scl);
        m.setMatrixAt(i, _m4);
      });
      m.instanceMatrix.needsUpdate = true;
      m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    mkInst(this.mats.mullion, fins, (f) => { _pos.set(f.x, f.y, f.z); _scl.set(f.sx, f.sy, f.sz); }, true);
    mkInst(this.mats.spandrel, bands, (f) => { _pos.set(f.x, f.y, f.z); _scl.set(f.sx, f.sy, f.sz); });
    mkInst(this.mats.balconySlab, slabs, (f) => { _pos.set(f.x, f.y, f.z); _scl.set(f.sx, f.sy, f.sz); }, true);
    mkInst(this.mats.railing, rails, (f) => { _pos.set(f.x, f.y, f.z); _scl.set(f.sx, f.sy, f.sz); });
    mkInst(this.mats.crown, crowns, (f) => { _pos.set(f.x, f.y, f.z); _scl.set(f.sx, f.sy, f.sz); }, true);
    mkInst(this.mats.canopy, canopies, (f) => {
      _q.setFromEuler(_eul.set(0, f.ry, 0)); _pos.set(f.x, f.y, f.z); _scl.set(f.sx, f.sy, f.sz);
    }, true);
    const awColors = [0x7a2230, 0x1f3558, 0x2a5a46, 0x8a5a1e, 0x4a2a5a];
    const awn = mkInst(this.mats.awning, awnings, (f) => {
      _q.setFromEuler(_eul.set(0.24, f.ry, 0)); _pos.set(f.x, f.y, f.z); _scl.set(f.sx, f.sy, f.sz);
    });
    if (awn) {
      const c = new THREE.Color();
      awnings.forEach((f, i) => { c.setHex(awColors[i % awColors.length]); awn.setColorAt(i, c); });
      if (awn.instanceColor) awn.instanceColor.needsUpdate = true;
    }

    // ⑥ 네온 간판 (간판 텍스처 6종 공유 · 발광)
    const signGeo = new THREE.PlaneGeometry(1, 1);
    for (let t = 0; t < 6; t++) {
      const list = signs.filter((sg) => sg.type === t);
      if (!list.length) continue;
      const mat = new THREE.MeshStandardMaterial({
        map: this.tex.neon[t], emissiveMap: this.tex.neon[t], emissive: 0xffffff, emissiveIntensity: 1.9,
        roughness: 0.45, metalness: 0.1, side: THREE.DoubleSide, transparent: true, alphaTest: 0.05
      });
      this.neonMats.push(mat);
      const m = new THREE.InstancedMesh(signGeo, mat, list.length);
      list.forEach((sg, i) => {
        _q.setFromEuler(_eul.set(0, sg.ry, 0));
        _pos.set(sg.x, sg.y, sg.z);
        _scl.set(sg.len, 0.9, 1);
        _m4.compose(_pos, _q, _scl);
        m.setMatrixAt(i, _m4);
      });
      m.instanceMatrix.needsUpdate = true;
      m.frustumCulled = false;
      this.group.add(m);
    }
  }

  /* ------------------------- v3: 젖은 아스팔트 웅덩이(반사) ------------------------- */
  _buildPuddles() {
    const rng = mulberry32(60606);
    const roadCenters = [];
    for (let i = -3; i <= 2; i++) roadCenters.push(i * STEP + STEP / 2);
    const puddles = [];
    for (const c of roadCenters) {
      for (let t = -118; t <= 118; t += 14) {
        if (roadCenters.some((c2) => Math.abs(t - c2) < 13)) continue;
        if (rng() < 0.5) puddles.push({ x: c + (rng() - 0.5) * 6.5, z: t + (rng() - 0.5) * 8, sx: 2.2 + rng() * 3.6, sz: 1.2 + rng() * 2.2, ry: rng() * Math.PI });
        if (rng() < 0.5) puddles.push({ x: t + (rng() - 0.5) * 8, z: c + (rng() - 0.5) * 6.5, sx: 1.2 + rng() * 2.2, sz: 2.2 + rng() * 3.6, ry: rng() * Math.PI });
      }
    }
    const geo = new THREE.CircleGeometry(1, 18);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.InstancedMesh(geo, this.mats.puddle, puddles.length);
    this.puddleMat = this.mats.puddle;
    puddles.forEach((pd, i) => {
      _q.setFromEuler(_eul.set(0, pd.ry, 0));
      _pos.set(pd.x, 0.028, pd.z); _scl.set(pd.sx, 1, pd.sz);
      _m4.compose(_pos, _q, _scl); mesh.setMatrixAt(i, _m4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.receiveShadow = false;
    this.group.add(mesh);
  }

  /* ------------------------- v3: 신호등 · 가드레일 · 버스정류장 ------------------------- */
  _buildStreetFurniture() {
    const rng = mulberry32(51515);
    const inter = [];
    for (const rx of [-72, -24, 24, 72]) for (const rz of [-72, -24, 24, 72]) inter.push([rx, rz]);

    const poles = [], arms = [], heads = [], lamps = [], posts = [], rails = [];
    for (const [ix, iz] of inter) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const px = ix + sx * 7.4, pz = iz + sz * 7.4;
        const nx = -sx, nz = -sz; // 팔이 교차로 중앙을 향함
        const yaw = Math.atan2(nx, nz);
        poles.push({ x: px, y: 3.1, z: pz });
        arms.push({ x: px + nx * 1.3, y: 6.05, z: pz + nz * 1.3, yaw });
        heads.push({ x: px + nx * 2.6, y: 5.7, z: pz + nz * 2.6, yaw });
        const lit = rng() < 0.5 ? 'g' : 'r';
        for (let k = 0; k < 3; k++) {
          const col = k === 0 ? 0xff3b30 : (k === 1 ? 0xffc83a : 0x3cff7a);
          const on = (k === 0 && lit === 'r') || (k === 2 && lit === 'g');
          lamps.push({ x: px + nx * 2.76, y: 5.98 - k * 0.28, z: pz + nz * 2.76, color: on ? col : 0x1a1414 });
        }
        this._addStaticBox(px - 0.14, 0, pz - 0.14, px + 0.14, 6.2, pz + 0.14, 'traffic');
      }
    }
    // 가드레일 — 중앙 블록 인도 가장자리
    for (let bi = -1; bi <= 1; bi++) for (let bj = -1; bj <= 1; bj++) {
      const cx = bi * STEP, cz = bj * STEP, half = BLOCK / 2 - 0.25;
      for (const s of [-1, 1]) {
        for (const t of [-12, 0, 12]) {
          if (rng() < 0.55) {
            posts.push({ x: cx + t - 1.5, y: 0.45, z: cz + s * half });
            rails.push({ x: cx + t, y: 0.72, z: cz + s * half, sx: 3.2, sy: 0.14, sz: 0.08 });
            posts.push({ x: cx + s * half, y: 0.45, z: cz + t - 1.5 });
            rails.push({ x: cx + s * half, y: 0.72, z: cz + t, sx: 0.08, sy: 0.14, sz: 3.2 });
          }
        }
      }
    }

    const mkInst = (geo, mat, arr, fn, cast = true) => {
      if (!arr.length) return null;
      const m = new THREE.InstancedMesh(geo, mat, arr.length);
      arr.forEach((it, i) => {
        _q.identity(); _scl.set(1, 1, 1); _pos.set(0, 0, 0);
        fn(it, i);
        _m4.compose(_pos, _q, _scl);
        m.setMatrixAt(i, _m4);
      });
      m.instanceMatrix.needsUpdate = true;
      m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    const poleGeo = new THREE.CylinderGeometry(0.09, 0.12, 6.2, 8);
    mkInst(poleGeo, this.mats.trafficPole, poles, (p) => { _pos.set(p.x, p.y, p.z); _scl.set(1, 1, 1); });
    mkInst(new THREE.BoxGeometry(1, 1, 1), this.mats.trafficPole, arms, (a) => {
      _q.setFromEuler(_eul.set(0, a.yaw, 0)); _pos.set(a.x, a.y, a.z); _scl.set(0.09, 0.09, 2.0);
    });
    mkInst(new THREE.BoxGeometry(1, 1, 1), this.mats.trafficPole, heads, (h) => {
      _q.setFromEuler(_eul.set(0, h.yaw, 0)); _pos.set(h.x, h.y, h.z); _scl.set(0.4, 1.05, 0.34);
    });
    const lampMesh = mkInst(new THREE.SphereGeometry(0.11, 8, 6), this.mats.trafficLamp, lamps, (l) => {
      _pos.set(l.x, l.y, l.z); _scl.set(1, 1, 1);
    }, false);
    if (lampMesh) {
      const c = new THREE.Color();
      lamps.forEach((l, i) => { c.setHex(l.color); lampMesh.setColorAt(i, c); });
      if (lampMesh.instanceColor) lampMesh.instanceColor.needsUpdate = true;
    }
    mkInst(new THREE.CylinderGeometry(0.05, 0.06, 0.9, 6), this.mats.guardrail, posts, (p) => { _pos.set(p.x, p.y, p.z); _scl.set(1, 1, 1); });
    mkInst(new THREE.BoxGeometry(1, 1, 1), this.mats.guardrail, rails, (r) => { _pos.set(r.x, r.y, r.z); _scl.set(r.sx, r.sy, r.sz); });

    // 버스정류장 (중앙 공원 도로변 3곳)
    const busStops = [
      { x: 15.6, z: -6, ry: -Math.PI / 2 },
      { x: -15.6, z: 6, ry: Math.PI / 2 },
      { x: 6, z: 15.6, ry: Math.PI }
    ];
    for (const bs of busStops) {
      const g = new THREE.Group(); g.position.set(bs.x, 0.12, bs.z); g.rotation.y = bs.ry;
      const mk = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
      mk(new THREE.BoxGeometry(4.2, 0.12, 1.8), this.mats.canopy, 0, 2.7, 0);
      mk(new THREE.CylinderGeometry(0.07, 0.07, 2.7, 8), this.mats.metal, -1.9, 1.35, -0.7);
      mk(new THREE.CylinderGeometry(0.07, 0.07, 2.7, 8), this.mats.metal, 1.9, 1.35, -0.7);
      mk(new THREE.BoxGeometry(4.0, 1.9, 0.06), this.mats.busGlass, 0, 1.4, -0.82);
      mk(new THREE.BoxGeometry(2.8, 0.5, 0.5), this.mats.bench, 0, 0.5, -0.45);
      mk(new THREE.BoxGeometry(1.3, 1.7, 0.08), this.mats.emissiveCool, 1.2, 1.5, 0.75);
      this.group.add(g);
      this._addStaticBox(bs.x - 2.2, 0, bs.z - 1.1, bs.x + 2.2, 2.8, bs.z + 1.1, 'busstop');
    }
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

    // v3: 가로등 헤일로(소프트 글로우 스프라이트) — 황혼/밤에 빛 번짐
    try {
      const haloPos = new Float32Array(n * 3);
      positions.forEach((p, i) => {
        haloPos[i * 3] = p.x + p.dx * 1.42; haloPos[i * 3 + 1] = 6.18; haloPos[i * 3 + 2] = p.z + p.dz * 1.42;
      });
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.BufferAttribute(haloPos, 3));
      const htex = new THREE.CanvasTexture(createGlowSpriteCanvas());
      htex.colorSpace = THREE.SRGBColorSpace;
      this.lampHaloMat = new THREE.PointsMaterial({
        map: htex, size: 7.5, sizeAttenuation: true, transparent: true, opacity: 0.85,
        blending: THREE.AdditiveBlending, depthWrite: false, color: 0xffd9a0, toneMapped: false
      });
      const halo = new THREE.Points(hg, this.lampHaloMat);
      halo.frustumCulled = false;
      halo.name = 'lamp-halos';
      this.group.add(halo);
    } catch (e) { /* 무시 */ }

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

  /* ------------------------- 나무 / 벤치 (v3 실사풍 가로수) ------------------------- */
  _buildTreesAndBenches() {
    // 공원 나무 + 도로변 가로수: 휘어진 줄기(Tube) + 다층 가지 + 겹친 알파 잎 클러스터 카드
    const rng = mulberry32(77123);
    const spots = [];
    const inBuilding = (x, z, pad = 0.9) => this.buildings.some((b) =>
      Math.abs(x - b.cx) < b.w / 2 + pad && Math.abs(z - b.cz) < b.d / 2 + pad);
    const pushSpot = (x, z, s = null) => {
      if (x > HOLE.x0 - 1.5 && x < HOLE.x0 + 6.5 && z > HOLE.z0 - 2.5 && z < HOLE.z1 + 2.5) return; // 지하 계단 구멍 회피
      if (Math.hypot(x, z - 8) < 3.6) return; // 스폰 지점 회피
      if (inBuilding(x, z, 1.0)) return;       // 건물 풋프린트 회피
      if (spots.some((o) => Math.hypot(o.x - x, o.z - z) < 2.8)) return;
      spots.push({ x, z, s: s ?? (0.85 + rng() * 0.45) });
    };
    const parkSpots = [
      [-11.5, -11.5], [-6.2, -12.8], [8.6, -12.2], [12.6, -7.4], [12.8, -12.8],
      [-12.4, 8.8], [-9.6, 13.2], [4.2, 14.2], [-13.0, -2.8], [-5.6, 8.4], [13.4, 8.6],
      // 로비 앞 광장
      [-13.2, -36.5], [13.2, -36.5], [-13.4, -64.5], [13.4, -64.5]
    ];
    for (const [x, z] of parkSpots) pushSpot(x, z);

    // 가로수: 도로변 인도 가장자리 (중심 블록은 촘촘히)
    for (let bi = -GRID; bi <= GRID; bi++) {
      for (let bj = -GRID; bj <= GRID; bj++) {
        if (bi === 0 && bj === 0) continue; // 중앙 공원은 위 parkSpots 사용
        const ring = Math.abs(bi) + Math.abs(bj);
        if (ring > 2) continue;
        const cx = bi * STEP, cz = bj * STEP;
        const half = BLOCK / 2 - 1.6; // 인도 가장자리(연석 안쪽)
        const prob = ring <= 1 ? 0.22 : 0.55;
        for (const sgn of [-1, 1]) {
          for (const t of [-12, 0, 12]) {
            if (rng() > prob) pushSpot(cx + t + (rng() - 0.5) * 1.2, cz + sgn * half, 0.78 + rng() * 0.26);
            if (rng() > prob) pushSpot(cx + sgn * half, cz + t + (rng() - 0.5) * 1.2, 0.78 + rng() * 0.26);
          }
        }
      }
    }

    const N = spots.length;
    const cardsPerTree = 8, branchesPerTree = 4;
    const trunkCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.16, 1.1, 0.06),
      new THREE.Vector3(-0.08, 2.2, 0.14), new THREE.Vector3(0.12, 3.25, 0.02), new THREE.Vector3(0.02, 3.9, 0.1)
    ]);
    const trunkGeo = new THREE.TubeGeometry(trunkCurve, 10, 0.2, 7, false);
    const rootGeo = new THREE.CylinderGeometry(0.32, 0.5, 0.55, 8);
    const branchGeo = new THREE.CylinderGeometry(0.045, 0.1, 1.5, 5);
    branchGeo.translate(0, 0.75, 0);
    const leafGeo = new THREE.PlaneGeometry(1, 1);

    const trunks = new THREE.InstancedMesh(trunkGeo, this.mats.trunk, N);
    const roots = new THREE.InstancedMesh(rootGeo, this.mats.trunk, N);
    const branches = new THREE.InstancedMesh(branchGeo, this.mats.trunk, N * branchesPerTree);
    const leaves = new THREE.InstancedMesh(leafGeo, this.mats.leafCluster, N * cardsPerTree);
    trunks.castShadow = true; roots.castShadow = true; branches.castShadow = true;
    leaves.castShadow = false; leaves.receiveShadow = false;
    trunks.frustumCulled = false; roots.frustumCulled = false; branches.frustumCulled = false; leaves.frustumCulled = false;
    const hideMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

    spots.forEach((sp, i) => {
      const s = sp.s;
      // ① 휘어진 줄기 + 뿌리 둥치
      _q.setFromEuler(_eul.set(0, rng() * Math.PI * 2, 0));
      _pos.set(sp.x, 0, sp.z); _scl.set(s, s, s);
      _m4.compose(_pos, _q, _scl); trunks.setMatrixAt(i, _m4);
      _q.identity();
      _pos.set(sp.x, 0.24 * s, sp.z); _scl.set(s, s, s);
      _m4.compose(_pos, _q, _scl); roots.setMatrixAt(i, _m4);

      // ② 다층 가지
      for (let k = 0; k < branchesPerTree; k++) {
        const yaw = rng() * Math.PI * 2;
        const tilt = 0.5 + rng() * 0.6;
        const by = (2.05 + k * 0.44) * s;
        _q.setFromEuler(_eul.set(tilt, yaw, 0, 'YXZ'));
        _pos.set(sp.x + Math.sin(yaw) * 0.1 * s, by, sp.z + Math.cos(yaw) * 0.1 * s);
        _scl.set(s * (0.8 + rng() * 0.4), s * (0.8 + rng() * 0.5), s * (0.8 + rng() * 0.4));
        _m4.compose(_pos, _q, _scl);
        branches.setMatrixAt(i * branchesPerTree + k, _m4);
      }
      // ③ 겹쳐진 알파 잎 클러스터 카드 (교차·다층)
      for (let k = 0; k < cardsPerTree; k++) {
        const a = (k / cardsPerTree) * Math.PI * 2 + rng() * 0.6;
        const rad = (0.45 + rng() * 1.3) * s;
        const ly = (3.0 + rng() * 1.85) * s;
        _pos.set(sp.x + Math.cos(a) * rad, ly, sp.z + Math.sin(a) * rad);
        _q.setFromEuler(_eul.set((rng() - 0.5) * 1.15, a + rng() * 1.6, (rng() - 0.5) * 0.9));
        const sc = (1.7 + rng() * 1.15) * s;
        _scl.set(sc, sc, sc);
        _m4.compose(_pos, _q, _scl);
        leaves.setMatrixAt(i * cardsPerTree + k, _m4);
      }

      // 충돌 + 파괴 가능 프롭
      const col = this._addStaticBox(sp.x - 0.38 * s, 0, sp.z - 0.38 * s, sp.x + 0.38 * s, 3.2 * s, sp.z + 0.38 * s, 'tree');
      this.props.push({
        kind: 'tree', x: sp.x, y: 2.8 * s, z: sp.z, radius: 1.5 * s, alive: true, col,
        hide: () => {
          trunks.setMatrixAt(i, hideMatrix); roots.setMatrixAt(i, hideMatrix);
          for (let k = 0; k < branchesPerTree; k++) branches.setMatrixAt(i * branchesPerTree + k, hideMatrix);
          for (let k = 0; k < cardsPerTree; k++) leaves.setMatrixAt(i * cardsPerTree + k, hideMatrix);
          trunks.instanceMatrix.needsUpdate = true; roots.instanceMatrix.needsUpdate = true;
          branches.instanceMatrix.needsUpdate = true; leaves.instanceMatrix.needsUpdate = true;
          col.alive = false;
        }
      });
    });
    trunks.instanceMatrix.needsUpdate = true; roots.instanceMatrix.needsUpdate = true;
    branches.instanceMatrix.needsUpdate = true; leaves.instanceMatrix.needsUpdate = true;
    this.group.add(trunks, roots, branches, leaves);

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

  /* ------------------------- v3: 조명 프리셋 연동 (황혼/밤/주간) ------------------------- */
  applyLighting(preset) {
    if (!preset) return;
    this._lighting = preset;
    if (!this.mats) return;
    const win = preset.windowGlow ?? 1.5;
    for (const k of Object.keys(this.mats.cells || {})) {
      this.mats.cells[k].emissiveIntensity = 0.55 + win * 0.68;
    }
    if (this.mats.storefront) this.mats.storefront.emissiveIntensity = 0.9 + (preset.neon ?? 1.2) * 0.95;
    if (this.mats.lampHead) this.mats.lampHead.emissiveIntensity = 0.3 + (preset.lampGlow ?? 1) * 0.95;
    for (const m of this.neonMats || []) m.emissiveIntensity = 0.35 + (preset.neon ?? 1) * 1.15;
    // 젖은 노면 반사 (황혼·밤에 roughness↓ metalness↑ → 환경맵 하이라이트)
    const wet = preset.wetness ?? 0.5;
    if (this.mats.ground) {
      this.mats.ground.roughness = 1 - wet * 0.66;
      this.mats.ground.metalness = 0.08 + wet * 0.44;
    }
    if (this.mats.pavement) this.mats.pavement.roughness = 1 - wet * 0.34;
    if (this.mats.sidewalk) this.mats.sidewalk.roughness = 1 - wet * 0.34;
    if (this.mats.puddle) this.mats.puddle.opacity = preset.puddleOpacity ?? 0.4;
    if (this.lampHaloMat) this.lampHaloMat.opacity = preset.haloOpacity ?? 0.5;
    if (this.mats.roadLine) { this.mats.roadLine.roughness = 0.55 - wet * 0.25; }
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

  /**
   * 사거리 무제한 레이캐스트 — origin에서 dir 방향으로 가장 먼저 부딪히는
   * 건물 셀 / 정적 콜라이더(도로 구조물·프롭) / 지면(y=0)까지의 거리와 지점.
   * 못 맞히면 null 반환 (호출자가 1,200m 초원거리 정리).
   */
  raycast(origin, dir, maxDist = 1200) {
    let best = maxDist + 1;
    let hit = null;
    const ox = origin.x, oy = origin.y, oz = origin.z;
    const dx = dir.x, dy = dir.y, dz = dir.z;

    // 지면(y=0) — 도로·보도
    if (dy < -1e-6 && oy > 0) {
      const t = -oy / dy;
      if (t >= 0 && t < best) {
        best = t;
        hit = { type: 'ground', cell: null, collider: null, t };
      }
    }

    // 건물 셀
    const cells = this.cells;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c.alive) continue;
      const t = rayAABB(ox, oy, oz, dx, dy, dz, c.x - c.hx, c.minY, c.z - c.hz, c.x + c.hx, c.maxY, c.z + c.hz);
      if (t >= 0 && t < best) { best = t; hit = { type: 'cell', cell: c, collider: null, t }; }
    }

    // 정적 콜라이더 (로비·지하·계단·가로등·나무·차·벤치)
    const statics = this.staticColliders;
    for (let i = 0; i < statics.length; i++) {
      const c = statics[i];
      if (!c.alive) continue;
      const t = rayAABB(ox, oy, oz, dx, dy, dz, c.x - c.hx, c.y - c.hy, c.z - c.hz, c.x + c.hx, c.y + c.hy, c.z + c.hz);
      if (t >= 0 && t < best) { best = t; hit = { type: c.tag || 'static', cell: null, collider: c, t }; }
    }

    if (!hit || best > maxDist) return null;
    return {
      type: hit.type,
      dist: best,
      t: best,
      cell: hit.cell,
      collider: hit.collider,
      point: new THREE.Vector3(ox + dx * best, oy + dy * best, oz + dz * best)
    };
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
