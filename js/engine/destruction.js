/*
 * JUJUTSU: AWAKENING — 파괴 시스템
 * ==============================================================================
 * · 실제 3D 월드 상태(건물 셀 alive/낙하)를 바꾸고, 그에 맞는 물리 파편·먼지·충격파·데칼을 만듭니다.
 * · 파편(InstancedMesh 풀), 먼지/불꽃(Points 풀), 충격파 링, 섬광 구체, 크레이터/그을음 데칼 모두 풀링.
 * · 모든 것은 '쿨타임·점수·체력' 없이 순수 시각/물리 효과만 담당합니다.
 */
import * as THREE from '../vendor/three.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function rand(a, b) { return a + Math.random() * (b - a); }
function randSign() { return Math.random() < 0.5 ? -1 : 1; }

/* ------------------------------------------------------------------ */
/*  파티클 풀 (Points + 커스텀 셰이더 + 소프트 스프라이트 텍스처)          */
/* ------------------------------------------------------------------ */
const PARTICLE_VERT = /* glsl */`
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  uniform float uScale;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (uScale / max(0.15, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;
const PARTICLE_FRAG = /* glsl */`
  precision mediump float;
  uniform sampler2D uMap;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    if (t.a < 0.004) discard;
    gl_FragColor = vec4(vColor * (0.55 + t.rgb * 0.6), t.a * vAlpha);
  }
`;

/** 소프트 파티클 스프라이트(원형 그라데이션) — 네모 점처럼 보이지 않게 교체 */
function makeSoftSpriteCanvas(kind = 'glow', size = 128) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;
  const g = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
  if (kind === 'glow') {
    // 밝은 코어 + 부드러운 헤일로
    g.addColorStop(0.0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.92)');
    g.addColorStop(0.42, 'rgba(255,255,255,0.42)');
    g.addColorStop(0.72, 'rgba(255,255,255,0.12)');
    g.addColorStop(1.0, 'rgba(255,255,255,0)');
  } else {
    // 연기/먼지: 중심은 진하고 가장자리는 완전히 사라지는 구름 모양
    g.addColorStop(0.0, 'rgba(255,255,255,0.88)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.52)');
    g.addColorStop(0.78, 'rgba(255,255,255,0.16)');
    g.addColorStop(1.0, 'rgba(255,255,255,0)');
  }
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cx, cx, 0, Math.PI * 2); ctx.fill();
  if (kind !== 'glow') {
    // 연기 얼룩(노이즈 원) — 원형 그라데이션 위에 부드럽게 섞음
    ctx.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * cx * 0.55;
      const rr = cx * (0.16 + Math.random() * 0.3);
      const gg = ctx.createRadialGradient(cx + Math.cos(a) * r, cx + Math.sin(a) * r, 0, cx + Math.cos(a) * r, cx + Math.sin(a) * r, rr);
      const v = Math.random() > 0.5 ? 255 : 190;
      gg.addColorStop(0, `rgba(${v},${v},${v},0.22)`);
      gg.addColorStop(1, `rgba(${v},${v},${v},0)`);
      ctx.fillStyle = gg;
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * r, cx + Math.sin(a) * r, rr, 0, Math.PI * 2); ctx.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

class ParticlePool {
  constructor(scene, max, blending, spriteTex) {
    this.max = max;
    this.cursor = 0;
    this.spriteTex = spriteTex || makeSoftSpriteCanvas(blending === THREE.AdditiveBlending ? 'glow' : 'smoke');
    const geo = new THREE.BufferGeometry();
    this.positions = new Float32Array(max * 3);
    this.colors = new Float32Array(max * 3);
    this.sizes = new Float32Array(max);
    this.alphas = new Float32Array(max);
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 600 }, uMap: { value: this.spriteTex } },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    this.geo = geo;
    this.items = [];
    for (let i = 0; i < max; i++) {
      this.items.push({
        active: false,
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1, size0: 1, size1: 2,
        r: 1, g: 1, b: 1, alpha0: 1, drag: 1.5, gravity: 0, growPow: 0.5
      });
    }
  }

  spawn(o) {
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    it.active = true;
    it.x = o.x; it.y = o.y; it.z = o.z;
    it.vx = o.vx || 0; it.vy = o.vy || 0; it.vz = o.vz || 0;
    it.life = 0;
    it.maxLife = o.life || 1.2;
    it.size0 = o.size0 ?? 0.6; it.size1 = o.size1 ?? 2.4;
    const c = o.color || { r: 1, g: 1, b: 1 };
    it.r = c.r; it.g = c.g; it.b = c.b;
    it.alpha0 = o.alpha ?? 0.7;
    it.drag = o.drag ?? 1.8;
    it.gravity = o.gravity ?? 0;
    it.growPow = o.growPow ?? 0.5;
  }

  update(dt, scale) {
    this.material.uniforms.uScale.value = scale;
    const pos = this.positions, col = this.colors, siz = this.sizes, alp = this.alphas;
    for (let i = 0; i < this.max; i++) {
      const it = this.items[i];
      const i3 = i * 3;
      if (!it.active) { alp[i] = 0; siz[i] = 0; continue; }
      it.life += dt;
      if (it.life >= it.maxLife) { it.active = false; alp[i] = 0; siz[i] = 0; continue; }
      const k = it.life / it.maxLife;
      const damp = Math.exp(-it.drag * dt);
      it.vx *= damp; it.vz *= damp;
      it.vy = it.vy * Math.exp(-it.drag * 0.4 * dt) + it.gravity * dt;
      it.x += it.vx * dt; it.y += it.vy * dt; it.z += it.vz * dt;
      pos[i3] = it.x; pos[i3 + 1] = it.y; pos[i3 + 2] = it.z;
      col[i3] = it.r; col[i3 + 1] = it.g; col[i3 + 2] = it.b;
      siz[i] = it.size0 + (it.size1 - it.size0) * Math.pow(k, it.growPow);
      const fadeIn = Math.min(1, k * 8);
      const fadeOut = Math.pow(1 - k, 1.4);
      alp[i] = it.alpha0 * fadeIn * fadeOut;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
  }

  reset() {
    for (const it of this.items) it.active = false;
  }

  dispose() {
    this.geo.dispose();
    this.material.dispose();
    if (this.spriteTex) this.spriteTex.dispose();
    this.points.parent && this.points.parent.remove(this.points);
  }
}

/* ------------------------------------------------------------------ */
/*  데칼 텍스처 (크레이터 / 그을음)                                     */
/* ------------------------------------------------------------------ */
function makeCraterCanvas() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  const cx = S / 2;
  // 중심 어두운 함몰
  const g = ctx.createRadialGradient(cx, cx, 4, cx, cx, cx);
  g.addColorStop(0, 'rgba(6,7,9,0.92)');
  g.addColorStop(0.35, 'rgba(22,24,28,0.82)');
  g.addColorStop(0.62, 'rgba(58,60,64,0.5)');
  g.addColorStop(0.82, 'rgba(90,92,96,0.22)');
  g.addColorStop(1, 'rgba(90,92,96,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cx, cx, 0, Math.PI * 2); ctx.fill();
  // 바깥 충격 자국 + 균열
  ctx.strokeStyle = 'rgba(12,13,15,0.75)';
  for (let i = 0; i < 16; i++) {
    const a = Math.random() * Math.PI * 2;
    const r0 = cx * (0.28 + Math.random() * 0.2);
    const r1 = cx * (0.6 + Math.random() * 0.38);
    ctx.lineWidth = 1 + Math.random() * 2.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cx + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a + rand(-0.2, 0.2)) * r1, cx + Math.sin(a + rand(-0.2, 0.2)) * r1);
    ctx.stroke();
  }
  // 자갈 점
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = cx * (0.3 + Math.random() * 0.62);
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(150,150,155,0.35)' : 'rgba(10,10,12,0.5)';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r, cx + Math.sin(a) * r, 1 + Math.random() * 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function makeScorchCanvas() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  const cx = S / 2;
  const g = ctx.createRadialGradient(cx, cx, 2, cx, cx, cx);
  g.addColorStop(0, 'rgba(4,4,5,0.92)');
  g.addColorStop(0.42, 'rgba(12,10,9,0.78)');
  g.addColorStop(0.68, 'rgba(28,22,18,0.42)');
  g.addColorStop(0.86, 'rgba(40,32,26,0.16)');
  g.addColorStop(1, 'rgba(40,32,26,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cx, cx, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 40; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = cx * (0.2 + Math.random() * 0.68);
    ctx.fillStyle = `rgba(6,5,5,${0.15 + Math.random() * 0.35})`;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r, cx + Math.sin(a) * r, 4 + Math.random() * 14, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

const STYLE_COLORS = {
  glass: [0xbfe0f5, 0x8fb8d8, 0x5d84a4, 0xdbeefb],
  concrete: [0xb8babe, 0x8f9297, 0x707479, 0xa2a5a9],
  brick: [0xa85a44, 0x8c4a37, 0xc07a60, 0x7a3e2e],
  residential: [0xd9caab, 0xbbab8a, 0x9d8e71, 0xe6d8ba]
};

/* v3 실사풍 파편: 불규칙 다면체(정점을 무작위로 흔든 Dodecahedron / Tetrahedron) */
function jitterGeometry(geo, amount = 0.24, seed = 1) {
  const pos = geo.attributes.position;
  let st = seed * 16807 % 2147483647;
  const rnd = () => { st = (st * 16807) % 2147483647; return (st / 2147483647) * 2 - 1; };
  const map = new Map();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)}:${pos.getY(i).toFixed(3)}:${pos.getZ(i).toFixed(3)}`;
    let off = map.get(key);
    if (!off) { off = [rnd() * amount, rnd() * amount, rnd() * amount]; map.set(key, off); }
    const kx = 1 + off[0] * 0.55, ky = 1 + off[1] * 0.55, kz = 1 + off[2] * 0.55;
    pos.setXYZ(i, pos.getX(i) * kx + off[0] * 0.18, pos.getY(i) * ky + off[1] * 0.18, pos.getZ(i) * kz + off[2] * 0.18);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/* ================================================================== */
/*  DestructionSystem                                                   */
/* ================================================================== */
export class DestructionSystem {
  constructor(scene, world, audio, rendererEngine, player) {
    this.scene = scene;
    this.world = world;
    this.audio = audio;
    this.rendererEngine = rendererEngine;
    this.player = player;
    this.onHitBosses = null; // (center, radius, info) => hitCount

    const q = rendererEngine.quality;
    this.maxDebris = Math.round(340 * q.debrisScale);
    this.dustCount = Math.round(460 * q.dustScale);
    this.glowCount = Math.round(260 * q.dustScale);

    this._initDebris();
    this._initRings();
    this._initFlashes();
    this._initDecals();
    this._initParticles();

    this._viewScale = 600;
  }

  _initDebris() {
    // v3: 단일 큐브 대신 3종 풀 — ① 불규칙 다면체 바위·콘크리트(Dodecahedron) ② 각진 파편(Tetrahedron) ③ 얇은 유리판 파편(Box 얇게)
    const rockCap = Math.max(48, Math.round(this.maxDebris * 0.5));
    const shardCap = Math.max(28, Math.round(this.maxDebris * 0.3));
    const glassCap = Math.max(18, Math.round(this.maxDebris * 0.2));
    const mkPool = (name, cap, geo, mat) => {
      const mesh = new THREE.InstancedMesh(geo, mat, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.name = 'debris-' + name;
      _m.makeScale(0, 0, 0);
      for (let i = 0; i < cap; i++) mesh.setMatrixAt(i, _m);
      mesh.instanceMatrix.needsUpdate = true;
      this.scene.add(mesh);
      return { mesh, cap, cursor: 0, dirty: false, had: false };
    };
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.04 });
    const shardMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.08 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.05, metalness: 0.6, envMapIntensity: 1.6,
      transparent: true, opacity: 0.62, side: THREE.DoubleSide
    });
    this.debrisPools = {
      rock: mkPool('rock', rockCap, jitterGeometry(new THREE.DodecahedronGeometry(0.5, 0), 0.28, 7), rockMat),
      shard: mkPool('shard', shardCap, jitterGeometry(new THREE.TetrahedronGeometry(0.62, 0), 0.3, 13), shardMat),
      glass: mkPool('glassShard', glassCap, new THREE.BoxGeometry(1, 1, 0.07), glassMat)
    };
    this.debrisMeshes = [this.debrisPools.rock.mesh, this.debrisPools.shard.mesh, this.debrisPools.glass.mesh];
    this.debrisMesh = this.debrisPools.rock.mesh; // v2 호환 별칭

    this.debris = [];
    for (let i = 0; i < this.maxDebris; i++) {
      this.debris.push({
        active: false, pool: null, slot: -1,
        x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, wx: 1, wy: 1, wz: 1,
        sx: 1, sy: 1, sz: 1,
        life: 0, maxLife: 7, floor: 0, resting: false, bounce: 0, color: null
      });
    }
    this.debrisCursor = 0;
    this._activeDebris = 0;
    this._hadDebris = false;
  }

  _initRings() {
    this.rings = [];
    const geo = new THREE.RingGeometry(0.84, 1.0, 64);
    geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.scene.add(mesh);
      this.rings.push({ mesh, active: false, t: 0, dur: 1, r0: 1, r1: 10, op: 1, vertical: false, cx: 0, cy: 0, cz: 0 });
    }
  }

  _initFlashes() {
    this.flashes = [];
    const geo = new THREE.SphereGeometry(1, 24, 16);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
        depthWrite: false, toneMapped: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.scene.add(mesh);
      this.flashes.push({ mesh, active: false, t: 0, dur: 0.35, r0: 1, r1: 8, op: 0.9 });
    }
  }

  _initDecals() {
    const mkPool = (size, texCanvas) => {
      const tex = new THREE.CanvasTexture(texCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      const mat = new THREE.MeshBasicMaterial({
        map: tex, transparent: true, depthWrite: false, toneMapped: false,
        polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6
      });
      const geo = new THREE.PlaneGeometry(1, 1);
      geo.rotateX(-Math.PI / 2);
      const meshes = [];
      for (let i = 0; i < size; i++) {
        const m = new THREE.Mesh(geo, mat);
        m.visible = false;
        m.renderOrder = 1;
        this.scene.add(m);
        meshes.push(m);
      }
      return { meshes, geo, mat, tex, cursor: 0 };
    };
    this.craterPool = mkPool(44, makeCraterCanvas());
    this.scorchPool = mkPool(44, makeScorchCanvas());
  }

  _initParticles() {
    // 소프트 원형 그라데이션 스프라이트: 불꽃/에너지(밝은 코어) · 연기/먼지(구름 모양)
    const glowTex = makeSoftSpriteCanvas('glow');
    const smokeTex = makeSoftSpriteCanvas('smoke');
    this.dust = new ParticlePool(this.scene, this.dustCount, THREE.NormalBlending, smokeTex);
    this.glow = new ParticlePool(this.scene, this.glowCount, THREE.AdditiveBlending, glowTex);
  }

  /* ------------------------- 기본 스폰 도우미 ------------------------- */
  spawnRing(pos, r0, r1, color, dur = 0.6, opacity = 0.85) {
    let slot = this.rings.find((r) => !r.active) || this.rings[0];
    slot.active = true; slot.t = 0; slot.dur = dur; slot.r0 = r0; slot.r1 = r1; slot.op = opacity;
    slot.cx = pos.x; slot.cy = pos.y; slot.cz = pos.z;
    slot.mesh.position.set(pos.x, pos.y, pos.z);
    slot.mesh.material.color.set(color);
    slot.mesh.material.opacity = opacity;
    slot.mesh.scale.setScalar(r0);
    slot.mesh.visible = true;
  }

  spawnFlash(pos, r0, r1, color, dur = 0.32, opacity = 0.9) {
    let slot = this.flashes.find((f) => !f.active) || this.flashes[0];
    slot.active = true; slot.t = 0; slot.dur = dur; slot.r0 = r0; slot.r1 = r1; slot.op = opacity;
    slot.mesh.position.copy(pos);
    slot.mesh.material.color.set(color);
    slot.mesh.material.opacity = opacity;
    slot.mesh.scale.setScalar(r0);
    slot.mesh.visible = true;
  }

  _decal(pool, pos, radius, rot = Math.random() * Math.PI * 2) {
    const m = pool.meshes[pool.cursor];
    pool.cursor = (pool.cursor + 1) % pool.meshes.length;
    const y = pos.y < -1 ? -4.29 : 0.06 + Math.random() * 0.012;
    m.position.set(pos.x, y, pos.z);
    m.rotation.y = rot;
    m.scale.setScalar(radius * 2);
    m.visible = true;
  }

  crater(pos, radius = 4) { this._decal(this.craterPool, pos, radius); }
  scorch(pos, radius = 6) { this._decal(this.scorchPool, pos, radius); }

  /** 파편 하나 스폰 (링 버퍼 — 오래된 것부터 덮어씀). kind: 'rock'|'shard'|'glass' */
  spawnDebris(x, y, z, opts = {}) {
    const d = this.debris[this.debrisCursor];
    this.debrisCursor = (this.debrisCursor + 1) % this.maxDebris;
    const size = opts.size ?? rand(0.35, 1.0);
    const kind = (opts.kind && this.debrisPools && this.debrisPools[opts.kind]) ? opts.kind : 'rock';
    const pool = this.debrisPools[kind];
    const slot = pool.cursor;
    pool.cursor = (pool.cursor + 1) % pool.cap;
    d.active = true; d.resting = false;
    d.pool = pool; d.slot = slot; d.kind = kind;
    d.x = x; d.y = y; d.z = z;
    d.vx = opts.vx ?? rand(-4, 4);
    d.vy = opts.vy ?? rand(2, 9);
    d.vz = opts.vz ?? rand(-4, 4);
    d.rx = Math.random() * 6; d.ry = Math.random() * 6; d.rz = Math.random() * 6;
    const spin = opts.spin ?? 3;
    d.wx = rand(-spin, spin); d.wy = rand(-spin, spin); d.wz = rand(-spin, spin);
    if (kind === 'glass') {
      // 얇은 유리판 파편: 납작하고 폭이 넓게
      d.sx = size * rand(0.9, 1.7); d.sy = size * rand(0.8, 1.5); d.sz = 1;
    } else if (kind === 'shard') {
      d.sx = size * rand(0.6, 1.1); d.sy = size * rand(0.7, 1.3); d.sz = size * rand(0.6, 1.1);
    } else {
      d.sx = size * rand(0.7, 1.25); d.sy = size * rand(0.55, 1.05); d.sz = size * rand(0.7, 1.25);
    }
    d.maxLife = opts.life ?? rand(4.5, 8);
    d.life = 0;
    d.floor = y < -1 ? -4.3 : 0;
    d.bounce = 0;
    const c = opts.color instanceof THREE.Color ? opts.color : new THREE.Color(opts.color ?? 0x9a9da2);
    d.color = c;
  }

  /** 먼지/연기 */
  spawnDust(x, y, z, opts = {}) {
    const c = new THREE.Color(opts.color ?? 0xb9b6ae);
    const g = opts.gray ?? 0;
    if (g) { const l = c.r * 0.299 + c.g * 0.587 + c.b * 0.114; c.setRGB(l, l, l); }
    this.dust.spawn({
      x, y, z,
      vx: opts.vx ?? rand(-1.5, 1.5),
      vy: opts.vy ?? rand(0.4, 1.6),
      vz: opts.vz ?? rand(-1.5, 1.5),
      life: opts.life ?? rand(0.9, 2.2),
      size0: opts.size0 ?? rand(1.0, 2.0),
      size1: opts.size1 ?? rand(3.5, 6.5),
      color: c,
      alpha: opts.alpha ?? 0.55,
      drag: opts.drag ?? 1.5,
      gravity: opts.gravity ?? 0.35,
      growPow: 0.55
    });
  }

  /** 빛나는 입자 (불꽃/에너지) */
  spawnGlow(x, y, z, opts = {}) {
    this.glow.spawn({
      x, y, z,
      vx: opts.vx ?? rand(-2, 2),
      vy: opts.vy ?? rand(0, 3),
      vz: opts.vz ?? rand(-2, 2),
      life: opts.life ?? rand(0.4, 1.1),
      size0: opts.size0 ?? rand(0.25, 0.6),
      size1: opts.size1 ?? rand(0.05, 0.2),
      color: new THREE.Color(opts.color ?? 0xffffff),
      alpha: opts.alpha ?? 0.95,
      drag: opts.drag ?? 2.2,
      gravity: opts.gravity ?? 1.5,
      growPow: 0.3
    });
  }

  /* ------------------------- 셀 질의 ------------------------- */
  _sphereOverlapCell(cell, cx, cy, cz, r) {
    const px = clamp(cx, cell.x - cell.hx, cell.x + cell.hx);
    const py = clamp(cy, cell.y - cell.hy, cell.y + cell.hy);
    const pz = clamp(cz, cell.z - cell.hz, cell.z + cell.hz);
    const dx = cx - px, dy = cy - py, dz = cz - pz;
    return dx * dx + dy * dy + dz * dz <= r * r;
  }

  _destroyCellWithFx(cell, center, opts = {}) {
    if (!cell.alive) return false;
    const colorList = STYLE_COLORS[cell.style] || STYLE_COLORS.concrete;
    const removed = this.world.destroyCell(cell);
    if (!removed) return false;
    const debrisFactor = opts.debris ?? 1;
    const dustFactor = opts.dust ?? 1;
    const force = opts.force ?? 12;

    // 파편: 셀 표면 중 폭발 중심에 가까운 쪽에서 튀어나옴
    const n = clamp(Math.round(rand(2, 4) * debrisFactor), 0, 8);
    for (let i = 0; i < n; i++) {
      let dx = cell.x - center.x, dy = cell.y - center.y, dz = cell.z - center.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len; dy /= len; dz /= len;
      const px = cell.x + rand(-2.2, 2.2) - dx * 1.5;
      const py = cell.y + rand(-1.6, 1.6) - dy * 1.0;
      const pz = cell.z + rand(-2.2, 2.2) - dz * 1.5;
      let vx, vy, vz;
      if (opts.mode === 'implode') {
        // 중심으로 빨려 들어간 뒤 튀어나감
        vx = -dx * rand(4, 12) + rand(-2, 2);
        vy = -dy * rand(4, 12) + rand(1, 4);
        vz = -dz * rand(4, 12) + rand(-2, 2);
      } else {
        const sp = force * rand(0.35, 1.0);
        vx = dx * sp + rand(-3, 3) + (opts.dir ? opts.dir.x * force * 0.4 : 0);
        vy = Math.abs(dy) * sp * 0.7 + rand(2, force * 0.5) + (opts.dir ? opts.dir.y * force * 0.3 : 0);
        vz = dz * sp + rand(-3, 3) + (opts.dir ? opts.dir.z * force * 0.4 : 0);
      }
      const kindRoll = Math.random();
      const kind = cell.style === 'glass'
        ? (kindRoll < 0.6 ? 'glass' : 'rock')
        : (kindRoll < 0.38 ? 'shard' : 'rock');
      this.spawnDebris(px, py, pz, {
        vx, vy, vz,
        kind,
        size: rand(0.35, 1.15) * (opts.debrisSize ?? 1),
        color: kind === 'glass' ? 0xbfe6ff : colorList[Math.floor(Math.random() * colorList.length)],
        spin: 4.5,
        life: rand(4, 8)
      });
    }
    // 스파크 (파편과 섞어 짧고 밝은 불꽃)
    const ns = clamp(Math.round(rand(1, 3) * debrisFactor), 0, 4);
    for (let i = 0; i < ns; i++) {
      const a = Math.random() * Math.PI * 2;
      this.spawnGlow(
        cell.x + rand(-1.8, 1.8), cell.y + rand(-1.2, 1.2), cell.z + rand(-1.8, 1.8),
        {
          color: i % 2 ? 0xffe2a8 : 0xffb14a, vx: Math.cos(a) * rand(4, 12), vy: rand(1, 7), vz: Math.sin(a) * rand(4, 12),
          life: rand(0.22, 0.5), size0: rand(0.25, 0.55), size1: 0.02, alpha: 0.95, drag: 1.6, gravity: 6
        }
      );
    }

    // 먼지
    const nd = clamp(Math.round(rand(1, 3) * dustFactor), 0, 4);
    for (let i = 0; i < nd; i++) {
      this.spawnDust(
        cell.x + rand(-2.2, 2.2),
        cell.y + rand(-1.5, 1.5),
        cell.z + rand(-2.2, 2.2),
        {
          color: cell.style === 'brick' ? 0xb08a78 : (cell.style === 'glass' ? 0xcfdbe6 : 0xc5c2ba),
          life: rand(1.0, 2.6),
          size0: rand(1.4, 2.6),
          size1: rand(4.5, 8),
          alpha: 0.5,
          vy: opts.mode === 'implode' ? rand(-1, 1) : rand(0.4, 2)
        }
      );
    }
    return true;
  }

  /* ------------------------- 파괴 오퍼레이션 ------------------------- */

  /** 구체 범위의 셀을 폭발로 파괴 (방사형 날림). count 반환 */
  blastSphere(center, radius, opts = {}) {
    const cells = this.world.cells;
    let count = 0;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (!cell.alive) continue;
      if (!this._sphereOverlapCell(cell, center.x, center.y, center.z, radius)) continue;
      if (this._destroyCellWithFx(cell, center, { mode: 'blast', ...opts })) count++;
    }
    // 프롭 파괴
    const props = this.world.hitProps(center.x, center.y, center.z, radius * 0.9);
    for (const p of props) this._propFx(p, center, opts.force ?? 20);
    // 보스 타격
    const hits = this.onHitBosses ? this.onHitBosses(center, radius, { kind: opts.kind || 'blast', force: opts.force ?? 20, dir: opts.dir || null }) : 0;
    return { cells: count, props: props.length, bosses: hits };
  }

  /** 구체 범위의 셀을 흡인 후 붕괴 */
  implodeSphere(center, radius, opts = {}) {
    const cells = this.world.cells;
    const targets = [];
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (!cell.alive) continue;
      if (!this._sphereOverlapCell(cell, center.x, center.y, center.z, radius)) continue;
      targets.push(cell);
    }
    let count = 0;
    for (const cell of targets) {
      if (this._destroyCellWithFx(cell, center, { mode: 'implode', ...opts })) count++;
    }
    const props = this.world.hitProps(center.x, center.y, center.z, radius * 0.9);
    for (const p of props) this._propFx(p, center, opts.force ?? 15);
    const hits = this.onHitBosses ? this.onHitBosses(center, radius, { kind: 'implode', force: opts.force ?? 15, dir: opts.dir || null }) : 0;
    return { cells: count, props: props.length, bosses: hits };
  }

  /** 직선(빔) 경로 위의 셀을 소멸 — 원점 p0, 방향 dir(정규화), 길이 length, 반경 radius */
  eraseAlongRay(p0, dir, length, radius, opts = {}) {
    const cells = this.world.cells;
    const segLen = length;
    const dirx = dir.x, diry = dir.y, dirz = dir.z;
    const ex = p0.x + dirx * segLen, ey = p0.y + diry * segLen, ez = p0.z + dirz * segLen;
    const rEff = radius + 2.6;
    const r2 = rEff * rEff;
    let count = 0;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (!cell.alive) continue;
      // 점(Cell 중심) → 선분 거리
      const vx = cell.x - p0.x, vy = cell.y - p0.y, vz = cell.z - p0.z;
      let t = vx * dirx + vy * diry + vz * dirz;
      t = clamp(t, 0, segLen);
      const qx = p0.x + dirx * t, qy = p0.y + diry * t, qz = p0.z + dirz * t;
      const dx = cell.x - qx, dy = cell.y - qy, dz = cell.z - qz;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      // 셀 AABB와 구체 정밀 확인
      if (!this._sphereOverlapCell(cell, qx, qy, qz, radius + 2.6)) continue;
      if (this._destroyCellWithFx(cell, { x: qx, y: qy, z: qz }, { mode: 'blast', ...opts, debris: opts.debris ?? 0.5 })) {
        count++;
        if (opts.sparkColor && Math.random() < 0.35) {
          this.spawnGlow(cell.x + rand(-2, 2), cell.y + rand(-2, 2), cell.z + rand(-2, 2), {
            color: opts.sparkColor, vy: rand(-1, 2), life: rand(0.5, 1.2), size0: rand(0.5, 1.1), size1: 0.1
          });
        }
      }
    }
    // 프롭: 경로상 표본 지점들
    const steps = Math.max(1, Math.floor(length / 6));
    for (let s = 0; s <= steps; s++) {
      const t = (s / steps) * length;
      const px = p0.x + dirx * t, py = p0.y + diry * t, pz = p0.z + dirz * t;
      const props = this.world.hitProps(px, py, pz, radius + 1.5);
      for (const p of props) this._propFx(p, centerOfPath(p0, dir, t), opts.force ?? 12);
    }
    const mid = { x: p0.x + dirx * segLen * 0.5, y: p0.y + diry * segLen * 0.5, z: p0.z + dirz * segLen * 0.5 };
    const hits = this.onHitBosses
      ? this.onHitBosses(mid, segLen * 0.5 + radius, { kind: opts.kind || 'beam', force: opts.force ?? 14, dir, segment: { p0, dir, length: segLen, radius } })
      : 0;
    return { cells: count, bosses: hits };
  }

  /** 선분(p0→p1)을 따라 얇게 절단 — 참격용 */
  cutAlongSegment(p0, p1, width, opts = {}) {
    const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const dir = { x: dx / len, y: dy / len, z: dz / len };
    const cells = this.world.cells;
    const rEff = width + 3.0;
    const r2 = rEff * rEff;
    let count = 0;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      if (!cell.alive) continue;
      const vx = cell.x - p0.x, vy = cell.y - p0.y, vz = cell.z - p0.z;
      let t = vx * dir.x + vy * dir.y + vz * dir.z;
      if (t < -3 || t > len + 3) continue;
      t = clamp(t, 0, len);
      const qx = p0.x + dir.x * t, qy = p0.y + dir.y * t, qz = p0.z + dir.z * t;
      const ex = cell.x - qx, ey = cell.y - qy, ez = cell.z - qz;
      if (ex * ex + ey * ey + ez * ez > r2) continue;
      // 절단 방향: 선분에 수직인 성분으로 갈라짐
      const sideX = ex - dir.x * (ex * dir.x + ey * dir.y + ez * dir.z);
      const sideY = ey - dir.y * (ex * dir.x + ey * dir.y + ez * dir.z);
      const sideZ = ez - dir.z * (ex * dir.x + ey * dir.y + ez * dir.z);
      const sLen = Math.hypot(sideX, sideY, sideZ) || 1;
      const s = randSign();
      if (this._destroyCellWithFx(cell, { x: qx, y: qy, z: qz }, { mode: 'cut', ...opts, dir: { x: sideX / sLen * 0.5, y: 0.35, z: sideZ / sLen * 0.5 } })) {
        count++;
      }
    }
    // 프롭 절단
    const steps = Math.max(1, Math.floor(len / 5));
    for (let s = 0; s <= steps; s++) {
      const t = (s / steps) * len;
      const px = p0.x + dx * (t / (len || 1)), py = p0.y + dy * (t / (len || 1)), pz = p0.z + dz * (t / (len || 1));
      const props = this.world.hitProps(px, py, pz, width + 1.2);
      for (const p of props) this._propFx(p, { x: px, y: py, z: pz }, opts.force ?? 12);
    }
    const mid = { x: p0.x + dx * 0.5, y: p0.y + dy * 0.5, z: p0.z + dz * 0.5 };
    const hits = this.onHitBosses
      ? this.onHitBosses(mid, len * 0.5 + width + 2.5, { kind: opts.kind || 'cut', force: opts.force ?? 12, segment: { p0, p1, radius: width + 2.5 } })
      : 0;
    return { cells: count, bosses: hits };
  }

  _propFx(prop, center, force = 16) {
    if (prop.kind === 'car') {
      for (let i = 0; i < 6; i++) {
        this.spawnDebris(prop.x + rand(-1, 1), prop.y + rand(-0.3, 0.8), prop.z + rand(-1.8, 1.8), {
          vx: rand(-9, 9), vy: rand(5, 15), vz: rand(-9, 9), size: rand(0.4, 0.9),
          color: [0x3a3d42, 0x8d9299, 0x1a1c20, 0x9a2f2a][i % 4], spin: 6, life: 6
        });
      }
      for (let i = 0; i < 3; i++) this.spawnDust(prop.x + rand(-1, 1), prop.y, prop.z + rand(-1.5, 1.5), { color: 0x8e8b85, life: rand(1.5, 2.6), size1: 6 });
      this.spawnGlow(prop.x, prop.y, prop.z, { color: 0xffb35c, life: 0.5, size0: 2.2, size1: 4, alpha: 0.6, vy: 1 });
    } else if (prop.kind === 'tree') {
      for (let i = 0; i < 5; i++) {
        this.spawnDebris(prop.x + rand(-1, 1), prop.y + rand(-0.6, 1.8), prop.z + rand(-1, 1), {
          vx: rand(-6, 6), vy: rand(4, 10), vz: rand(-6, 6), size: rand(0.35, 0.9),
          color: [0x4d8a45, 0x5a4430, 0x3f7a3a][i % 3], spin: 5, life: 5
        });
      }
      for (let i = 0; i < 4; i++) this.spawnDust(prop.x + rand(-1.5, 1.5), prop.y + 1 + rand(-1, 1), prop.z + rand(-1.5, 1.5), { color: 0x6f9a5f, life: rand(1, 2), size1: 5, alpha: 0.5 });
    } else if (prop.kind === 'lamp') {
      this.spawnGlow(prop.x, prop.y + 2.8, prop.z, { color: 0xfff0c0, life: 0.4, size0: 1.5, size1: 3, alpha: 0.8 });
      for (let i = 0; i < 2; i++) this.spawnDebris(prop.x, prop.y + rand(0, 2), prop.z, { vx: rand(-5, 5), vy: rand(3, 8), vz: rand(-5, 5), size: rand(0.25, 0.5), color: 0x30343a, spin: 6, life: 4 });
    } else {
      for (let i = 0; i < 3; i++) this.spawnDebris(prop.x, prop.y + 0.3, prop.z, {
        vx: rand(-6, 6), vy: rand(3, 8), vz: rand(-6, 6), size: rand(0.3, 0.6), color: prop.kind === 'bench' ? 0x6b4a2f : 0x9a9da2, spin: 5, life: 4
      });
    }
  }

  /** world.onCellCollapsed 콜백: 완전히 무너진 셀의 먼지·파편 */
  cellCollapsedFx(cell) {
    const colorList = STYLE_COLORS[cell.style] || STYLE_COLORS.concrete;
    for (let i = 0; i < 3; i++) {
      this.spawnDebris(cell.x + rand(-2.5, 2.5), 0.6 + rand(0, 1.5), cell.z + rand(-2.5, 2.5), {
        vx: rand(-5, 5), vy: rand(2, 7), vz: rand(-5, 5),
        size: rand(0.4, 1.1), color: colorList[Math.floor(Math.random() * colorList.length)], spin: 4, life: rand(4, 7)
      });
    }
    for (let i = 0; i < 4; i++) {
      this.spawnDust(cell.x + rand(-3, 3), 1.2 + rand(0, 2.5), cell.z + rand(-3, 3), {
        color: 0xc5c0b6, life: rand(1.4, 3), size0: rand(2, 3.5), size1: rand(7, 11), alpha: 0.55, vy: rand(0.6, 2.2)
      });
    }
    if (this.audio && Math.random() < 0.5) this.audio.collapse();
  }

  /* ------------------------- 업데이트 ------------------------- */
  _updateDebris(dt) {
    const arr = this.debris;
    const pools = this.debrisPools;
    const gravity = -26;
    // 풀별 갱신 플래그 초기화
    for (const k of Object.keys(pools)) { pools[k].dirty = false; }
    let anyActive = false;
    for (let i = 0; i < this.maxDebris; i++) {
      const d = arr[i];
      if (!d.active) continue;
      anyActive = true;
      const pool = d.pool;
      const mesh = pool.mesh;
      pool.dirty = true;
      d.life += dt;
      if (d.life >= d.maxLife) {
        d.active = false;
        _m.makeScale(0, 0, 0);
        mesh.setMatrixAt(d.slot, _m);
        continue;
      }
      if (!d.resting) {
        d.vy += gravity * dt;
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        d.rx += d.wx * dt; d.ry += d.wy * dt; d.rz += d.wz * dt;
        const half = Math.min(d.sx, d.sy, d.sz) * 0.4;
        if (d.y - half < d.floor) {
          d.y = d.floor + half;
          if (Math.abs(d.vy) > 2.2 && d.bounce < 2) {
            d.vy = -d.vy * 0.36;
            d.vx *= 0.62; d.vz *= 0.62;
            d.wx *= 0.55; d.wy *= 0.55; d.wz *= 0.55;
            d.bounce++;
          } else {
            d.resting = true;
            d.vy = 0; d.vx = 0; d.vz = 0; d.wx = 0; d.wy = 0; d.wz = 0;
            d.ry = Math.round(d.ry / 0.25) * 0.25;
          }
        }
      }
      const remain = d.maxLife - d.life;
      const shrink = remain < 0.6 ? Math.max(0, remain / 0.6) : 1;
      _p.set(d.x, d.y, d.z);
      _e.set(d.rx, d.ry, d.rz);
      _q.setFromEuler(_e);
      _s.set(d.sx * shrink, d.sy * shrink, (d.kind === 'glass' ? d.sx : d.sz) * shrink);
      _m.compose(_p, _q, _s);
      mesh.setMatrixAt(d.slot, _m);
      if (d.color) mesh.setColorAt(d.slot, d.color);
    }
    for (const k of Object.keys(pools)) {
      const pool = pools[k];
      if (pool.dirty || pool.had) {
        pool.mesh.instanceMatrix.needsUpdate = true;
        if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
      }
      pool.had = pool.dirty;
    }
    this._hadDebris = anyActive;
  }

  _updateRings(dt) {
    for (const r of this.rings) {
      if (!r.active) continue;
      r.t += dt;
      const k = r.t / r.dur;
      if (k >= 1) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const ease = 1 - Math.pow(1 - k, 2.6);
      const rad = r.r0 + (r.r1 - r.r0) * ease;
      r.mesh.scale.setScalar(Math.max(0.01, rad));
      r.mesh.material.opacity = r.op * Math.pow(1 - k, 1.6);
    }
  }

  _updateFlashes(dt) {
    for (const f of this.flashes) {
      if (!f.active) continue;
      f.t += dt;
      const k = f.t / f.dur;
      if (k >= 1) { f.active = false; f.mesh.visible = false; continue; }
      const ease = 1 - Math.pow(1 - k, 3);
      f.mesh.scale.setScalar(Math.max(0.01, f.r0 + (f.r1 - f.r0) * ease));
      f.mesh.material.opacity = f.op * Math.pow(1 - k, 2);
    }
  }

  update(dt) {
    // 파티클 크기 스케일 (해상도·FOV 반영)
    const re = this.rendererEngine;
    if (re && re.camera) {
      const h = re.renderer.domElement.height || 1080;
      const fovRad = THREE.MathUtils.degToRad(re.camera.fov);
      this._viewScale = h / (2 * Math.tan(fovRad / 2));
    }
    this._updateDebris(dt);
    this._updateRings(dt);
    this._updateFlashes(dt);
    this.dust.update(dt, this._viewScale);
    this.glow.update(dt, this._viewScale);
  }

  reset() {
    for (const d of this.debris) { d.active = false; d.pool = null; d.slot = -1; }
    _m.makeScale(0, 0, 0);
    for (const k of Object.keys(this.debrisPools)) {
      const pool = this.debrisPools[k];
      for (let i = 0; i < pool.cap; i++) pool.mesh.setMatrixAt(i, _m);
      pool.mesh.instanceMatrix.needsUpdate = true;
      pool.cursor = 0; pool.had = true; pool.dirty = false;
    }
    this._hadDebris = true;
    for (const r of this.rings) { r.active = false; r.mesh.visible = false; }
    for (const f of this.flashes) { f.active = false; f.mesh.visible = false; }
    for (const m of this.craterPool.meshes) m.visible = false;
    for (const m of this.scorchPool.meshes) m.visible = false;
    this.craterPool.cursor = 0;
    this.scorchPool.cursor = 0;
    this.dust.reset();
    this.glow.reset();
  }
}

function centerOfPath(p0, dir, t) {
  return { x: p0.x + dir.x * t, y: p0.y + dir.y * t, z: p0.z + dir.z * t };
}
