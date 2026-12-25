/*
 * JUJUTSU: AWAKENING — 기술(수인) 시스템
 * ==============================================================================
 * 9개 기술(고죠 5 + 스쿠나 4)의 고유 3D 이펙트·파괴·카메라·사운드를 담당합니다.
 *   고죠: 무하한(Infinity) · 창(Blue) · 혁(Red) · 허식 자(Hollow Purple) · 무량공처(Unlimited Void)
 *   스쿠나: 해(Dismantle) · 팔(Cleave) · 개(Fuga) · 복마어주자(Malevolent Shrine)
 * 모든 기술은 제한·쿨타임 없이 연속 발동 가능합니다. (도메인 계열은 재발동 시 해제)
 */
import * as THREE from '../vendor/three.js';
import { getCharacter, getTechnique } from '../config/characters.js';

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _tmpV = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
const _tmpQ = new THREE.Quaternion();

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function rand(a, b) { return a + Math.random() * (b - a); }
function randSign() { return Math.random() < 0.5 ? -1 : 1; }

/* ------------------------------------------------------------------ */
/*  셰이더                                                              */
/* ------------------------------------------------------------------ */
const ORB_VERT = /* glsl */`
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vV = normalize(-mv.xyz);
    vP = position;
    gl_Position = projectionMatrix * mv;
  }
`;
const ORB_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uTime;
  uniform float uOpacity;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.1);
    float swirl = 0.5 + 0.5 * sin(vP.x * 5.0 + uTime * 5.0 + sin(vP.y * 6.0 - uTime * 3.2) * 2.0);
    float swirl2 = 0.5 + 0.5 * sin(vP.z * 7.0 - uTime * 4.0 + vP.y * 3.0);
    vec3 col = mix(uColorA, uColorB, clamp(fres * 0.6 + swirl * 0.35 + swirl2 * 0.15, 0.0, 1.0));
    float a = (0.32 + fres * 0.62 + swirl * 0.18) * uOpacity;
    gl_FragColor = vec4(col * (0.75 + fres * 1.9 + swirl * 0.3), a);
  }
`;

const SLASH_VERT = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const SLASH_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float x = vUv.x;
    float y = vUv.y;
    float arc = 0.5 + 0.17 * sin(x * 3.14159) - 0.085;
    float d = abs(y - arc);
    float core = smoothstep(0.085, 0.0, d);
    float glow = smoothstep(0.30, 0.0, d) * 0.45;
    float ends = smoothstep(0.0, 0.16, x) * smoothstep(1.0, 0.80, x);
    float a = (core + glow) * ends * uOpacity;
    vec3 col = mix(uColorA, uColorB, core);
    gl_FragColor = vec4(col * (1.0 + core * 1.5), a);
  }
`;

const BARRIER_VERT = /* glsl */`
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vW;
  void main() {
    vN = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vV = normalize(-mv.xyz);
    vW = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * mv;
  }
`;
const BARRIER_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uOpacity;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vW;
  void main() {
    float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.6);
    float gx = sin(vW.x * 5.5 + uTime * 1.6);
    float gy = sin(vW.y * 5.5 - uTime * 1.1);
    float gz = sin(vW.z * 5.5 + uTime * 1.3);
    float grid = smoothstep(0.86, 1.0, max(max(abs(gx * gy), abs(gy * gz)), abs(gz * gx)));
    float ripple = 0.5 + 0.5 * sin(vW.y * 2.2 - uTime * 3.0 + vW.x * 0.8);
    float a = (fres * 0.55 + grid * 0.32 + 0.025 + ripple * 0.03) * uOpacity;
    vec3 col = uColor * (0.9 + fres * 1.9 + grid * 0.9);
    gl_FragColor = vec4(col, a);
  }
`;

const VOID_VERT = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const VOID_FRAG = /* glsl */`
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uTime;
  uniform float uFade;
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash(i);
    float n100 = hash(i + vec3(1,0,0));
    float n010 = hash(i + vec3(0,1,0));
    float n110 = hash(i + vec3(1,1,0));
    float n001 = hash(i + vec3(0,0,1));
    float n101 = hash(i + vec3(1,0,1));
    float n011 = hash(i + vec3(0,1,1));
    float n111 = hash(i + vec3(1,1,1));
    return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
               mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
  }
  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.07 + vec3(11.3, 7.1, 4.7);
      a *= 0.5;
    }
    return v;
  }
  void main() {
    vec3 d = normalize(vDir);
    float n1 = fbm(d * 3.4 + vec3(uTime * 0.02, 0.0, -uTime * 0.015));
    float n2 = fbm(d * 6.5 - vec3(0.0, uTime * 0.02, uTime * 0.01));
    vec3 col = mix(vec3(0.015, 0.0, 0.07), uColorA, smoothstep(0.25, 0.85, n1));
    col += uColorB * pow(n2, 3.5) * 0.75;
    // 별
    vec3 g = floor(d * 240.0);
    float h = hash(g);
    float tw = 0.55 + 0.45 * sin(uTime * 3.0 + h * 60.0);
    col += vec3(step(0.9962, h) * tw) * 1.3;
    // 정보의 흐름 (방사형 줄무늬)
    float lines = pow(abs(sin(d.y * 34.0 + n1 * 7.0 + uTime * 0.7)), 26.0);
    col += uColorB * lines * 0.35;
    float lines2 = pow(abs(sin(d.x * 26.0 - n2 * 6.0 - uTime * 0.5)), 30.0);
    col += uColorA * lines2 * 0.28;
    gl_FragColor = vec4(col, uFade);
  }
`;

/* ================================================================== */
/*  TechniqueSystem                                                     */
/* ================================================================== */
export class TechniqueSystem {
  constructor({ scene, camera, player, world, destruction, audio, rendererEngine, hooks }) {
    this.scene = scene;
    this.camera = camera;
    this.player = player;
    this.world = world;
    this.destruction = destruction;
    this.audio = audio;
    this.rendererEngine = rendererEngine;
    this.hooks = hooks || {};

    this.root = new THREE.Group();
    this.root.name = 'technique-fx';
    this.scene.add(this.root);

    this.characterId = 'gojo';
    this.effects = [];
    this.timers = [];
    this.infinity = null;
    this.domain = null;
    this._o = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this._cool = 0; // 같은 프레임 중복 방지용 아님 — 순수 프레임 타임

    this.geos = {
      sphere: new THREE.SphereGeometry(1, 32, 24),
      sphereLow: new THREE.SphereGeometry(1, 20, 14),
      torus: new THREE.TorusGeometry(1, 0.035, 8, 48),
      torusThin: new THREE.TorusGeometry(1, 0.016, 6, 40),
      plane: new THREE.PlaneGeometry(1, 1),
      beam: (() => {
        const g = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
        g.rotateX(Math.PI / 2);
        g.translate(0, 0, 0.5);
        return g;
      })()
    };
  }

  setCharacter(char) {
    this.characterId = char.id;
    this.reset();
  }

  get infinityActive() {
    return !!(this.infinity && this.infinity.timer > 0);
  }

  get domainActive() {
    return !!this.domain;
  }

  /* ------------------------- 헬퍼 ------------------------- */
  _after(delay, fn) {
    this.timers.push({ t: delay, fn });
  }

  _makeOrb(colorA, colorB, opacity = 1) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColorA: { value: new THREE.Color(colorA) },
        uColorB: { value: new THREE.Color(colorB) },
        uTime: { value: 0 },
        uOpacity: { value: opacity }
      },
      vertexShader: ORB_VERT,
      fragmentShader: ORB_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false
    });
    const mesh = new THREE.Mesh(this.geos.sphere, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    return mesh;
  }

  _makeTorus(color, opacity = 0.85, thin = false) {
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false
    });
    const mesh = new THREE.Mesh(thin ? this.geos.torusThin : this.geos.torus, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    return mesh;
  }

  _makeSlash(colorA, colorB, opacity = 1) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColorA: { value: new THREE.Color(colorA) },
        uColorB: { value: new THREE.Color(colorB) },
        uOpacity: { value: opacity }
      },
      vertexShader: SLASH_VERT,
      fragmentShader: SLASH_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false
    });
    const mesh = new THREE.Mesh(this.geos.plane, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;
    return mesh;
  }

  _makeBeam(color, opacity = 0.6) {
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false
    });
    const mesh = new THREE.Mesh(this.geos.beam, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    return mesh;
  }

  _targetPoint(origin, dir, dist, minY = 1.6, maxDist = 400) {
    const p = new THREE.Vector3().copy(origin).addScaledVector(dir, dist);
    if (p.y < minY) p.y = minY;
    p.x = clamp(p.x, -150, 150);
    p.z = clamp(p.z, -150, 150);
    return p;
  }

  _ground(center) {
    return { x: center.x, y: 0, z: center.z };
  }

  /** 카메라를 향하는 참격 이펙트 스폰 */
  spawnSlashFx(pos, colorA, colorB, length, width, angle, life = 0.26, delay = 0) {
    const mesh = this._makeSlash(colorA, colorB, 1);
    mesh.position.copy(pos);
    // 카메라 빌보드 + 롤
    mesh.quaternion.copy(this.camera.quaternion);
    mesh.rotateZ(angle);
    mesh.scale.set(length * 1.05, width, 1);
    mesh.visible = delay <= 0;
    this.root.add(mesh);
    let t = -delay;
    const fx = {
      update: (dt) => {
        t += dt;
        if (t < 0) return true;
        if (!mesh.visible) mesh.visible = true;
        const k = Math.min(1, t / life);
        // 길게 늘어나며 사라짐
        mesh.scale.set(length * (1 + k * 0.25), width * (1 - k * 0.5), 1);
        mesh.material.uniforms.uOpacity.value = Math.pow(1 - k, 1.2);
        return t < life;
      },
      dispose: () => { this.root.remove(mesh); mesh.material.dispose(); }
    };
    this.effects.push(fx);
    return fx;
  }

  /* ================================================================ */
  /*  발동                                                             */
  /* ================================================================ */
  cast(techId) {
    const tech = getTechnique(this.characterId, techId);
    if (!tech) return false;
    // 도메인 토글: 같은 도메인 재발동 → 해제
    if (tech.effect === 'void' || tech.effect === 'shrine') {
      if (this.domain && this.domain.techId === tech.id) {
        this._endDomain();
        return true;
      }
      if (this.domain) this._endDomain();
    }
    const fn = this['_cast_' + tech.effect];
    if (!fn) return false;
    if (this.hooks.onTechnique) this.hooks.onTechnique(tech);
    fn.call(this, tech);
    return true;
  }

  /* ------------------------- 무하한 ------------------------- */
  _cast_infinity(tech) {
    const dur = tech.params.duration;
    this.player.playCastPose(tech.pose, tech.color, 0.9);
    this.audio.play(tech.sound);
    this.player.addShake(tech.camera.shake);
    this.player.kickFov(tech.camera.fov, 0.3);

    if (this.infinity) {
      this.infinity.timer = dur;
      return;
    }
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(tech.color) },
        uTime: { value: 0 },
        uOpacity: { value: 0 }
      },
      vertexShader: BARRIER_VERT,
      fragmentShader: BARRIER_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false
    });
    const mesh = new THREE.Mesh(this.geos.sphere, mat);
    mesh.scale.setScalar(tech.params.radius);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    this.root.add(mesh);

    // 내부 은은한 구체
    const inner = this._makeOrb(tech.color, tech.color2, 0.22);
    mesh.add(inner);
    inner.scale.setScalar(0.82);

    this.infinity = {
      timer: dur,
      max: dur,
      mesh, mat, inner,
      pulseT: 0,
      tech
    };
    // 발동 순간 퍼지는 링
    const p = this.player.getPosition();
    this.destruction.spawnRing({ x: p.x, y: p.y + 0.08, z: p.z }, 0.6, 5.5, tech.color, 0.6, 0.7);
    this.destruction.spawnRing({ x: p.x, y: p.y + 1.0, z: p.z }, 0.4, 3.6, tech.color2, 0.5, 0.55);
  }

  _updateInfinity(dt) {
    const inf = this.infinity;
    if (!inf) return;
    inf.timer -= dt;
    const fadeIn = Math.min(1, (inf.max - inf.timer) / 0.25);
    const fadeOut = Math.min(1, inf.timer / 0.8);
    inf.mat.uniforms.uTime.value += dt;
    inf.mat.uniforms.uOpacity.value = fadeIn * fadeOut;
    inf.inner.material.uniforms.uTime.value += dt;
    inf.inner.material.uniforms.uOpacity.value = 0.22 * fadeIn * fadeOut;
    inf.mesh.position.set(this.player.pos.x, this.player.pos.y + 1.0, this.player.pos.z);
    const pulse = 1 + Math.sin(performance.now() * 0.004) * 0.02;
    inf.mesh.scale.setScalar(inf.tech.params.radius * pulse);

    inf.pulseT -= dt;
    if (inf.pulseT <= 0) {
      inf.pulseT = 1.15;
      this.destruction.spawnRing({ x: this.player.pos.x, y: this.player.pos.y + 0.08, z: this.player.pos.z }, inf.tech.params.radius * 0.5, inf.tech.params.radius * 2.6, inf.tech.color, 1.0, 0.4);
      for (const b of this._nearbyBosses(this.player.pos, 8)) {
        // 가까이 온 주령은 밀려남
        if (b.knockback) b.knockback(_tmpV.set(b.group.position.x - this.player.pos.x, 0, b.group.position.z - this.player.pos.z).normalize(), 3.5);
      }
    }
    if (inf.timer <= 0) {
      this.root.remove(inf.mesh);
      inf.mat.dispose();
      inf.inner.material.dispose();
      this.infinity = null;
    }
  }

  _nearbyBosses(pos, radius) {
    if (this.hooks.getBosses) {
      return this.hooks.getBosses(pos, radius);
    }
    return [];
  }

  /* ------------------------- 창 (蒼) ------------------------- */
  _cast_blue(tech) {
    const aim = this.player.getAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone();
    const center = this._targetPoint(origin, dir, tech.params.distance, 1.9);
    const castT = tech.params.castTime;
    const P = tech.params, D = tech.destruction;

    this.player.playCastPose(tech.pose, tech.color, castT + 0.5);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, castT);

    const orb = this._makeOrb(tech.color, tech.color2, 1);
    orb.position.copy(center);
    this.root.add(orb);
    const ring = this._makeTorus(tech.color2, 0.8, true);
    ring.position.copy(center);
    this.root.add(ring);
    const ring2 = this._makeTorus(tech.color, 0.7, true);
    ring2.position.copy(center);
    this.root.add(ring2);

    let t = 0, fired = false, fade = 0;
    const fx = {
      update: (dt) => {
        t += dt;
        const k = Math.min(1, t / castT);
        const r = 0.3 + Math.pow(k, 1.5) * P.orbRadius;
        orb.scale.setScalar(r);
        orb.material.uniforms.uTime.value = t * 5;
        ring.scale.setScalar(r * 1.45);
        ring.rotation.x += dt * 3.2; ring.rotation.y += dt * 2.4;
        ring2.scale.setScalar(r * 1.75);
        ring2.rotation.y -= dt * 2.8; ring2.rotation.z += dt * 1.6;

        if (!fired) {
          // 흡인 파티클
          for (let i = 0; i < 3; i++) {
            const a = Math.random() * Math.PI * 2;
            const b = rand(-1.2, 1.2);
            const rr = rand(5, 12) * (1.15 - k * 0.45);
            const sx = center.x + Math.cos(a) * Math.cos(b) * rr;
            const sy = Math.max(0.4, center.y + Math.sin(b) * rr * 0.75);
            const sz = center.z + Math.sin(a) * Math.cos(b) * rr;
            const pull = 3.2 / Math.max(0.35, t + 0.15);
            this.destruction.spawnDust(sx, sy, sz, {
              color: 0xbfe3ff, life: 0.42, size0: 0.9, size1: 0.25, alpha: 0.55,
              vx: (center.x - sx) * pull, vy: (center.y - sy) * pull, vz: (center.z - sz) * pull,
              drag: 0.15, gravity: 0
            });
            this.destruction.spawnGlow(sx, sy, sz, {
              color: i % 2 ? tech.color : tech.color2, life: 0.42, size0: 0.55, size1: 0.08, alpha: 0.9,
              vx: (center.x - sx) * (pull + 0.6), vy: (center.y - sy) * (pull + 0.6), vz: (center.z - sz) * (pull + 0.6),
              drag: 0.1, gravity: 0
            });
          }
          if (t >= castT) {
            fired = true;
            // 뭉개짐: 흡인 후 붕괴
            this.destruction.implodeSphere(center, D.radius, { force: D.force, debris: D.debris, dust: D.dust, kind: 'implode' });
            this.destruction.spawnFlash(center, 1.2, 7.5, tech.color2, 0.32, 0.95);
            this.destruction.spawnRing(center, 0.8, D.radius, tech.color, 0.75, 0.95);
            this.destruction.spawnRing(center, 0.4, D.radius * 0.72, tech.color2, 0.55, 0.8);
            this.destruction.spawnRing({ x: center.x, y: 0.1, z: center.z }, 1, D.radius * 1.2, tech.color, 0.9, 0.6);
            if (center.y < 9) this.destruction.crater({ x: center.x, y: 0, z: center.z }, 4.8);
            for (let i = 0; i < 34; i++) {
              this.destruction.spawnGlow(center.x, center.y, center.z, {
                color: i % 2 ? tech.color : tech.color2,
                vx: rand(-18, 18), vy: rand(-12, 18), vz: rand(-18, 18),
                life: rand(0.45, 1.15), size0: rand(0.6, 1.5), size1: 0.05, alpha: 0.95, drag: 2.0, gravity: 2
              });
            }
            this.player.addShake(tech.camera.shake);
            this.player.kickFov(tech.camera.fov, 0.05);
          }
        } else {
          fade += dt;
          const f = Math.max(0, 1 - fade / 0.24);
          orb.scale.setScalar(Math.max(0.001, P.orbRadius * f * 1.15));
          orb.material.uniforms.uOpacity.value = f;
          ring.scale.setScalar(P.orbRadius * 1.6 * (1 + fade * 3));
          ring.material.opacity = f * 0.7;
          ring2.scale.setScalar(P.orbRadius * 2.0 * (1 + fade * 4));
          ring2.material.opacity = f * 0.5;
          if (fade > 0.26) return false;
        }
        return true;
      },
      dispose: () => {
        this.root.remove(orb); this.root.remove(ring); this.root.remove(ring2);
        orb.material.dispose(); ring.material.dispose(); ring2.material.dispose();
      }
    };
    this.effects.push(fx);
  }

  /* ------------------------- 혁 (赫) ------------------------- */
  _cast_red(tech) {
    const aim = this.player.getAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone();
    const center = this._targetPoint(origin, dir, tech.params.distance, 1.6);
    const D = tech.destruction;

    this.player.playCastPose(tech.pose, tech.color, 0.75);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, 0.3);
    this.player.addShake(tech.camera.shake);

    // 충격 확산 구체
    const core = this._makeOrb(tech.color, tech.color2, 1);
    core.position.copy(center);
    core.scale.setScalar(1.2);
    this.root.add(core);
    const shell = new THREE.Mesh(this.geos.sphereLow, new THREE.MeshBasicMaterial({
      color: tech.color, transparent: true, opacity: 0.5, wireframe: true,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false
    }));
    shell.position.copy(center);
    shell.scale.setScalar(1.5);
    this.root.add(shell);

    // 실제 파괴
    this.destruction.blastSphere(center, D.radius, { force: D.force, debris: D.debris, dust: D.dust, dir, kind: 'blast' });
    this.destruction.spawnFlash(center, 1.2, 6.5, tech.color2, 0.28, 0.95);
    this.destruction.spawnRing(center, 1.0, D.radius, tech.color, 0.6, 0.95);
    this.destruction.spawnRing(center, 0.6, D.radius * 0.66, tech.color2, 0.42, 0.8);
    this.destruction.spawnRing({ x: center.x, y: 0.1, z: center.z }, 1.2, D.radius * 1.35, tech.color, 0.8, 0.65);
    if (center.y < 10) this.destruction.crater({ x: center.x, y: 0, z: center.z }, 5.4);
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = rand(0.1, 1.2);
      const sp = rand(8, 30);
      this.destruction.spawnGlow(center.x, center.y, center.z, {
        color: i % 3 === 0 ? tech.color2 : tech.color,
        vx: Math.cos(a) * sp, vy: up * sp * 0.7, vz: Math.sin(a) * sp,
        life: rand(0.35, 0.9), size0: rand(0.6, 1.6), size1: 0.05, alpha: 1, drag: 2.4, gravity: 4
      });
    }

    let t = 0;
    const fx = {
      update: (dt) => {
        t += dt;
        const k = Math.min(1, t / 0.4);
        const ease = 1 - Math.pow(1 - k, 3);
        core.scale.setScalar(1.2 + ease * (D.radius * 0.55));
        core.material.uniforms.uTime.value = t * 9;
        core.material.uniforms.uOpacity.value = Math.pow(1 - k, 1.6);
        shell.scale.setScalar(1.5 + ease * D.radius);
        shell.material.opacity = 0.5 * Math.pow(1 - k, 2);
        shell.rotation.y += dt * 2.5;
        shell.rotation.x += dt * 1.2;
        return t < 0.48;
      },
      dispose: () => {
        this.root.remove(core); this.root.remove(shell);
        core.material.dispose(); shell.material.dispose();
      }
    };
    this.effects.push(fx);
  }

  /* ------------------------- 허식 자 (茈) ------------------------- */
  _cast_purple(tech) {
    const aim = this.player.getAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone();
    const P = tech.params, D = tech.destruction;
    const castT = P.castTime;

    this.player.playCastPose(tech.pose, tech.color, castT + 0.7);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, castT + 0.5);
    this.player.addShake(0.12);

    // ---- 차지: 창(파랑) + 혁(빨강) 융합 ----
    const blueOrb = this._makeOrb(0x2f8cff, 0xcfe9ff, 1);
    const redOrb = this._makeOrb(0xff3b46, 0xffd2c2, 1);
    const purpleOrb = this._makeOrb(0xb34bff, 0xf6e0ff, 1);
    const chargePos = new THREE.Vector3().copy(origin).addScaledVector(dir, 1.7);
    blueOrb.position.copy(chargePos);
    redOrb.position.copy(chargePos);
    purpleOrb.position.copy(chargePos);
    purpleOrb.scale.setScalar(0.01);
    this.root.add(blueOrb, redOrb, purpleOrb);

    let phase = 'charge';
    let t = 0;
    let fireOrigin = null;
    let projectile = null;
    let travel = 0;
    let beam = null;
    let beamLen = 0;
    let endFade = 0;
    let explodePos = null;

    const self = this;
    const fx = {
      update: (dt) => {
        t += dt;
        if (phase === 'charge') {
          const k = Math.min(1, t / castT);
          const cx = origin.x, cy = origin.y, cz = origin.z;
          const r = 0.12 + k * 0.75;
          const orbit = (1 - k) * 0.55 + 0.08;
          blueOrb.position.set(cx + dir.x * 1.7 + Math.cos(t * 14) * orbit, cy + dir.y * 1.7 + Math.sin(t * 14) * orbit, cz + dir.z * 1.7);
          redOrb.position.set(cx + dir.x * 1.7 - Math.cos(t * 14) * orbit, cy + dir.y * 1.7 - Math.sin(t * 14) * orbit, cz + dir.z * 1.7);
          blueOrb.scale.setScalar(r * 0.62);
          redOrb.scale.setScalar(r * 0.62);
          blueOrb.material.uniforms.uTime.value = t * 8;
          redOrb.material.uniforms.uTime.value = t * 8;
          purpleOrb.position.copy(chargePos);
          purpleOrb.scale.setScalar(r * (0.4 + k * 0.9));
          purpleOrb.material.uniforms.uTime.value = t * 7;
          blueOrb.material.uniforms.uOpacity.value = 1 - k * 0.6;
          redOrb.material.uniforms.uOpacity.value = 1 - k * 0.6;
          if (Math.random() < 0.8) {
            const a = Math.random() * Math.PI * 2;
            const rr = 1.4 - k * 0.9;
            self.destruction.spawnGlow(
              chargePos.x + Math.cos(a) * rr, chargePos.y + Math.sin(a * 1.7) * rr * 0.6, chargePos.z + Math.sin(a) * rr,
              { color: Math.random() < 0.5 ? 0x9ad0ff : 0xff8a8a, vx: (chargePos.x - (chargePos.x + Math.cos(a) * rr)) * 3, vy: 0, vz: (chargePos.z - (chargePos.z + Math.sin(a) * rr)) * 3, life: 0.32, size0: 0.45, size1: 0.05, alpha: 0.9, drag: 0.5, gravity: 0 }
            );
          }
          if (t >= castT) {
            // ---- 발사 ----
            phase = 'fly';
            blueOrb.visible = false; redOrb.visible = false;
            fireOrigin = new THREE.Vector3().copy(origin).addScaledVector(dir, 2.2);
            purpleOrb.position.copy(fireOrigin);
            purpleOrb.scale.setScalar(P.orbRadius);
            purpleOrb.material.uniforms.uOpacity.value = 1;
            const halo = self._makeTorus(0xd9a8ff, 0.85, true);
            halo.scale.setScalar(P.orbRadius * 1.5);
            purpleOrb.add(halo);
            const halo2 = self._makeTorus(0x8a5cff, 0.6, true);
            halo2.scale.setScalar(P.orbRadius * 1.9);
            halo2.rotation.x = 1.2;
            purpleOrb.add(halo2);
            purpleOrb.userData.r1 = halo; purpleOrb.userData.r2 = halo2;

            beam = self._makeBeam(0xa855f7, 0.45);
            beam.position.copy(fireOrigin);
            beam.quaternion.setFromUnitVectors(Z_AXIS, dir);
            beam.scale.set(2.4, 2.4, 0.01);
            self.root.add(beam);

            self.player.addShake(0.85);
            self.audio.boom(1.0, { f0: 130, f1: 24, dur: 1.1, noiseF0: 2600, noiseF1: 70 });
          }
          return true;
        }

        if (phase === 'fly') {
          const prevPos = _tmpV.copy(purpleOrb.position);
          const step = P.speed * dt;
          travel += step;
          purpleOrb.position.copy(fireOrigin).addScaledVector(dir, travel);
          const pos = _tmpV2.copy(purpleOrb.position);

          // 경로 위 모든 것을 소멸
          self.destruction.eraseAlongRay(prevPos, dir, step + 1.2, D.radius, {
            force: D.force, debris: D.debris, dust: D.dust, sparkColor: 0xc98cff, kind: 'beam', dir
          });

          // 빔 시각화 (길이 = travel)
          beamLen = travel;
          beam.scale.set(2.4, 2.4, Math.max(0.01, beamLen));
          beam.material.opacity = 0.42;

          purpleOrb.rotation.y += dt * 4;
          purpleOrb.material.uniforms.uTime.value = t * 8;
          if (purpleOrb.userData.r1) { purpleOrb.userData.r1.rotation.z += dt * 5; purpleOrb.userData.r2.rotation.y += dt * 4; }
          purpleOrb.scale.setScalar(P.orbRadius * (0.95 + Math.sin(t * 30) * 0.06));

          // 잔불/파편 빛
          for (let i = 0; i < 3; i++) {
            self.destruction.spawnGlow(pos.x + rand(-1.5, 1.5), pos.y + rand(-1.5, 1.5), pos.z + rand(-1.5, 1.5), {
              color: i % 2 ? 0xd9a8ff : 0x8f4dff, vx: rand(-3, 3) - dir.x * 4, vy: rand(-1, 3), vz: rand(-3, 3) - dir.z * 4,
              life: rand(0.35, 0.8), size0: rand(0.7, 1.5), size1: 0.05, alpha: 0.9, drag: 1.4, gravity: 1
            });
          }
          if (Math.random() < 0.6) {
            self.destruction.spawnDust(pos.x, pos.y, pos.z, { color: 0xb596e6, life: rand(0.7, 1.3), size0: 1.6, size1: 5.5, alpha: 0.4, vy: 0.8, drag: 1.5 });
          }
          if (Math.random() < 0.35) self.player.addShake(0.12);

          // 종료 조건: 최대 사거리 or 지면/구조물 충돌
          const hitGround = pos.y <= 0.9;
          const hitStruct = !hitGround && !self.world.isFreeSpot(pos.x, pos.z, 0.5, pos.y + 0.6);
          if (travel >= P.maxDist || hitGround || hitStruct) {
            explodePos = pos.clone();
            if (explodePos.y < 1.5) explodePos.y = 1.5;
            phase = 'end';
            endFade = 0;

            self.destruction.blastSphere(explodePos, D.endRadius, { force: 22, debris: 1.1, dust: 1.6, kind: 'purple', dir });
            self.destruction.spawnFlash(explodePos, 2.5, 14, 0xf0d4ff, 0.45, 1.0);
            self.destruction.spawnFlash(explodePos, 1.2, 8, 0xb34bff, 0.3, 0.9);
            self.destruction.spawnRing(explodePos, 2, D.endRadius, 0xb34bff, 0.85, 0.95);
            self.destruction.spawnRing(explodePos, 1, D.endRadius * 0.7, 0xf0d4ff, 0.6, 0.8);
            self.destruction.spawnRing({ x: explodePos.x, y: 0.1, z: explodePos.z }, 2, D.endRadius * 1.4, 0x9a5cff, 1.0, 0.65);
            if (explodePos.y < 14) self.destruction.crater({ x: explodePos.x, y: 0, z: explodePos.z }, 7.5);
            for (let i = 0; i < 44; i++) {
              const a = Math.random() * Math.PI * 2, b = rand(-1, 1);
              const sp = rand(10, 34);
              self.destruction.spawnGlow(explodePos.x, explodePos.y, explodePos.z, {
                color: i % 2 ? 0xd9a8ff : 0xb34bff,
                vx: Math.cos(a) * sp, vy: b * sp * 0.8 + 6, vz: Math.sin(a) * sp,
                life: rand(0.5, 1.3), size0: rand(0.7, 1.8), size1: 0.05, alpha: 1, drag: 2.0, gravity: 2
              });
            }
            self.player.addShake(1.2);
            self.audio.boom(1.1, { f0: 120, f1: 22, dur: 1.6, noiseF0: 2600, noiseF1: 60 });
          }
          return true;
        }

        // ---- end: 폭발 후 정리 ----
        endFade += dt;
        const k = Math.min(1, endFade / 0.5);
        purpleOrb.position.copy(explodePos);
        purpleOrb.scale.setScalar(Math.max(0.01, P.orbRadius * (1 + k * 2.2) * (1 - k)));
        purpleOrb.material.uniforms.uOpacity.value = 1 - k;
        purpleOrb.material.uniforms.uTime.value += dt * 4;
        beam.material.opacity = 0.42 * Math.pow(1 - k, 2);
        return endFade < 0.55;
      },
      dispose: () => {
        self.root.remove(blueOrb, redOrb, purpleOrb);
        blueOrb.material.dispose(); redOrb.material.dispose(); purpleOrb.material.dispose();
        if (purpleOrb.userData.r1) purpleOrb.userData.r1.material.dispose();
        if (purpleOrb.userData.r2) purpleOrb.userData.r2.material.dispose();
        if (beam) { self.root.remove(beam); beam.material.dispose(); }
      }
    };
    this.effects.push(fx);
  }

  /* ------------------------- 무량공처 ------------------------- */
  _cast_void(tech) {
    const P = tech.params;
    this.player.playCastPose(tech.pose, tech.color, 1.5);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, P.castTime + 0.6);
    this.player.addShake(tech.camera.shake);
    this.hooks.onDomain && this.hooks.onDomain('casting', 'void'); // 화면 반전 예열
    this._after(P.castTime, () => {
      this._startVoidDomain(tech);
    });
  }

  _startVoidDomain(tech) {
    const P = tech.params;
    const p = this.player.getPosition();
    const center = new THREE.Vector3(p.x, 1.2, p.z);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColorA: { value: new THREE.Color(0x5b2fd6) },
        uColorB: { value: new THREE.Color(0xd7b8ff) },
        uTime: { value: 0 },
        uFade: { value: 0 }
      },
      vertexShader: VOID_VERT,
      fragmentShader: VOID_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      toneMapped: false,
      fog: false
    });
    const dome = new THREE.Mesh(this.geos.sphere, mat);
    dome.position.copy(center);
    dome.scale.setScalar(0.05);
    dome.frustumCulled = false;
    dome.renderOrder = -5;
    this.root.add(dome);

    // 내부 별가루 입자(공간을 떠다니는 빛)
    const innerGlow = this._makeOrb(0x7a5cff, 0xffffff, 0.0);
    innerGlow.position.copy(center);
    innerGlow.scale.setScalar(P.radius * 0.99);
    innerGlow.material.side = THREE.BackSide;
    this.root.add(innerGlow);

    this.domain = {
      type: 'void',
      techId: tech.id,
      tech,
      center,
      radius: P.radius,
      timer: P.duration,
      max: P.duration,
      dome, mat, innerGlow, handle: null,
      startT: 0,
      startingT: 0,
      pulseT: 0,
      stunT: 0,
      audioHandle: null,
      ending: false,
      fade: 0
    };

    if (this.rendererEngine) this.rendererEngine.setMood('void');
    this.hooks.onDomain && this.hooks.onDomain('void');
    this.player.addShake(0.5);
    this.player.playCastPose('pray', 0x7a5cff, 1.2);

    // 주령 정보 과부하
    this.destruction.onHitBosses && this.destruction.onHitBosses(center, P.radius, { kind: 'void', force: 0 });
    this.destruction.spawnRing({ x: center.x, y: 0.15, z: center.z }, 2, P.radius, 0x8a6bff, 1.2, 0.85);
    this.destruction.spawnRing({ x: center.x, y: 6, z: center.z }, 2, P.radius * 0.8, 0xd7b8ff, 1.0, 0.6);
    this.destruction.spawnFlash(center, 2, 16, 0xb79bff, 0.6, 0.7);
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      this.destruction.spawnGlow(center.x + Math.cos(a) * rand(2, 12), rand(0.5, 6), center.z + Math.sin(a) * rand(2, 12), {
        color: 0xbfa4ff, vx: rand(-1, 1), vy: rand(1, 5), vz: rand(-1, 1), life: rand(1.0, 2.4), size0: rand(0.5, 1.3), size1: 0.05, alpha: 0.9, drag: 0.6, gravity: 0.3
      });
    }
  }

  _cast_shrine(tech) {
    const P = tech.params;
    this.player.playCastPose(tech.pose, tech.color, 1.7);
    this.player.kickFov(tech.camera.fov, P.castTime + 0.6);
    this.player.addShake(tech.camera.shake);

    this._after(P.castTime, () => {
      this._startShrineDomain(tech);
    });
  }

  _startShrineDomain(tech) {
    const P = tech.params;
    const pp = this.player.getPosition();
    const sy = Math.sin(this.player.yaw), cy = Math.cos(this.player.yaw);
    const fwdX = -sy, fwdZ = -cy;
    let scx = clamp(pp.x + fwdX * 14, -90, 90);
    let scz = clamp(pp.z + fwdZ * 14, -90, 90);
    const center = new THREE.Vector3(scx, 0, scz);

    // ---- 신사 모델 생성 ----
    const shrine = this._buildShrine();
    shrine.position.set(scx, -18, scz);
    shrine.rotation.y = this.player.yaw + Math.PI; // 입구가 플레이어 쪽을 향하도록
    this.root.add(shrine);

    // 영역 내 건물 정리(신사가 내려앉는 자리) — 잠시 뒤 폭발
    this._after(0.65, () => {
      this.destruction.blastSphere({ x: scx, y: 3, z: scz }, 12, { force: 26, debris: 1.5, dust: 1.8, kind: 'shrine' });
      this.destruction.spawnRing({ x: scx, y: 0.15, z: scz }, 2, 18, 0xff4436, 0.9, 0.9);
      this.player.addShake(0.85);
      if (this.audio) this.audio.collapse();
    });

    this.domain = {
      type: 'shrine',
      techId: tech.id,
      tech,
      center,
      radius: P.radius,
      timer: P.duration,
      max: P.duration,
      shrine,
      slashT: 0.5,
      stunT: 0,
      emberT: 0,
      riseT: 0,
      ending: false,
      fade: 0,
      audioHandle: null
    };

    if (this.rendererEngine) this.rendererEngine.setMood('shrine');
    this.hooks.onDomain && this.hooks.onDomain('shrine');
    this.domain.audioHandle = this.audio.play(tech.sound);
    this.player.addShake(0.6);
    this.player.playCastPose('pray', 0xff3b4e, 1.2);
    this.destruction.onHitBosses && this.destruction.onHitBosses(this.domain.center, P.radius, { kind: 'shrine', force: 14 });
    this.destruction.spawnRing({ x: scx, y: 0.15, z: scz }, 2, P.radius, 0xff3b30, 1.2, 0.85);
  }

  _buildShrine() {
    const g = new THREE.Group();
    const crimson = new THREE.MeshStandardMaterial({ color: 0x8c1220, roughness: 0.55, metalness: 0.15, emissive: 0x1a0204, emissiveIntensity: 0.8 });
    const darkWood = new THREE.MeshStandardMaterial({ color: 0x1b080a, roughness: 0.7, metalness: 0.1 });
    const bone = new THREE.MeshStandardMaterial({ color: 0xe6ddcf, roughness: 0.8, metalness: 0.02 });
    const ember = new THREE.MeshStandardMaterial({ color: 0xff5a3c, emissive: 0xff2a14, emissiveIntensity: 2.2, roughness: 0.5 });
    const glowLine = new THREE.MeshBasicMaterial({ color: 0xff5533, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });

    const addBox = (w, h, d, x, y, z, mat, ry = 0, rx = 0, rz = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      g.add(m);
      return m;
    };
    const addCyl = (rt, rb, h, x, y, z, mat, seg = 12) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      g.add(m);
      return m;
    };

    // 기단(플랫폼) + 계단
    addBox(20, 1.2, 20, 0, 0.6, 0, darkWood);
    addBox(21.5, 0.35, 21.5, 0, 1.35, 0, crimson);
    for (let i = 0; i < 3; i++) addBox(7, 0.3, 0.9, 0, 0.15 + (2 - i) * 0.0, 11 + i * 0.85, darkWood);
    addBox(7, 0.3, 0.9, 0, 0.15, 11.4, darkWood);
    addBox(7, 0.6, 0.9, 0, 0.3, 12.25, darkWood);
    addBox(7, 0.9, 0.9, 0, 0.45, 13.1, darkWood);

    // 기둥 4개 (본전)
    for (const [px, pz] of [[-6, -5], [6, -5], [-6, 5], [6, 5]]) {
      addCyl(0.55, 0.68, 9.5, px, 1.5 + 4.75, pz, crimson, 14);
      addBox(1.7, 0.5, 1.7, px, 1.75, pz, darkWood);
      // 기둥의 붉은 발광 띠
      const band = addCyl(0.6, 0.6, 0.22, px, 6.2, pz, ember, 14);
      band.material = ember;
    }
    // 바깥 회랑 기둥 4개
    for (const [px, pz] of [[-8.6, -2], [8.6, -2], [-8.6, 6], [8.6, 6]]) {
      addCyl(0.32, 0.4, 6.4, px, 1.5 + 3.2, pz, crimson, 10);
    }

    // 지붕 (겹처마 + 처마 끝 들림)
    addBox(22, 0.55, 22, 0, 11.2, 0, darkWood);
    addBox(20.5, 0.5, 20.5, 0, 12.0, 0, crimson);
    addBox(16, 0.55, 16, 0, 13.1, 0, crimson);
    addBox(11, 1.1, 11, 0, 14.0, 0, darkWood);
    addBox(7, 0.7, 7, 0, 14.85, 0, crimson);
    // 처마 끝 들림 (모서리 4곳)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addBox(3.6, 0.35, 1.2, sx * 10.6, 11.55, sz * 10.6, darkWood, sx * sz * -0.7, 0, sx * 0.35);
        addBox(1.2, 0.35, 3.6, sx * 10.6, 11.55, sz * 10.6, darkWood, sx * sz * -0.7, 0, sx * 0.35);
      }
    }
    // 꼭대기 장식 + 뿔
    addBox(0.5, 2.2, 0.5, 0, 16.4, 0, ember);
    addCyl(0.1, 0.5, 2.6, -2.4, 16.0, 0, bone, 8).rotation.z = 0.5;
    addCyl(0.1, 0.5, 2.6, 2.4, 16.0, 0, bone, 8).rotation.z = -0.5;

    // 토리이 문 (정면)
    addCyl(0.42, 0.5, 10, -5.5, 1.5 + 5, 10.5, crimson, 12);
    addCyl(0.42, 0.5, 10, 5.5, 1.5 + 5, 10.5, crimson, 12);
    addBox(14.5, 0.6, 0.8, 0, 11.9, 10.5, darkWood);
    addBox(12, 0.45, 0.5, 0, 10.4, 10.5, crimson);
    addBox(16.5, 0.5, 1.4, 0, 12.5, 10.5, crimson);
    // 토리이 끝 들림
    addBox(2.4, 0.45, 1.2, -8.4, 12.85, 10.5, crimson, 0, 0, 0.22);
    addBox(2.4, 0.45, 1.2, 8.4, 12.85, 10.5, crimson, 0, 0, -0.22);

    // 해골 장식 (입구 양옆 + 지붕 위)
    const skull = (x, y, z, s = 1) => {
      const sk = new THREE.Mesh(new THREE.SphereGeometry(0.85 * s, 12, 10), bone);
      sk.position.set(x, y, z);
      sk.scale.set(1, 1.12, 0.95);
      g.add(sk);
      const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.9 * s, 0.5 * s, 0.8 * s), bone);
      jaw.position.set(x, y - 0.55 * s, z + 0.1 * s);
      g.add(jaw);
      // 뿔
      const h1 = new THREE.Mesh(new THREE.ConeGeometry(0.16 * s, 1.3 * s, 7), bone);
      h1.position.set(x - 0.6 * s, y + 0.75 * s, z);
      h1.rotation.z = 0.6;
      g.add(h1);
      const h2 = h1.clone();
      h2.position.x = x + 0.6 * s;
      h2.rotation.z = -0.6;
      g.add(h2);
      // 눈
      for (const ex of [-0.28 * s, 0.28 * s]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.13 * s, 8, 6), ember);
        eye.position.set(x + ex, y + 0.1 * s, z + 0.68 * s);
        g.add(eye);
      }
    };
    skull(-8.4, 2.7, 10.2, 1.15);
    skull(8.4, 2.7, 10.2, 1.15);
    skull(0, 16.2, 4.6, 0.8);

    // 내부 붉은 빛 / 안쪽 벽면
    addBox(10.5, 7.5, 0.3, 0, 5.2, -6.5, darkWood);
    const innerGlow = addBox(8.5, 5.5, 0.15, 0, 5.0, -6.25, glowLine);
    innerGlow.material = glowLine;
    // 바닥의 불타는 균열
    addBox(12, 0.08, 12, 0, 1.56, 0, glowLine).rotation.y = 0.785;

    return g;
  }

  /* ------------------------- 해 (解) ------------------------- */
  _cast_dismantle(tech) {
    const aim = this.player.getAim(this._o, this._d);
    const origin = this._o.clone();
    const dirBase = this._d.clone();
    const P = tech.params, D = tech.destruction;

    this.player.playCastPose(tech.pose, tech.color, 0.55);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, 0.12);
    this.player.addShake(tech.camera.shake);

    const cuts = P.cuts;
    for (let i = 0; i < cuts; i++) {
      this._after(i * 0.045, () => {
        // 시선 방향 주변으로 부채꼴 참격 방향 계산
        const yawOff = rand(-P.fan, P.fan);
        const pitchOff = rand(-0.22, 0.22);
        const cp = Math.cos(this.player.pitch + pitchOff), sp = Math.sin(this.player.pitch + pitchOff);
        const sy = Math.sin(this.player.yaw + yawOff), cy = Math.cos(this.player.yaw + yawOff);
        const d = new THREE.Vector3(-sy * cp, sp, -cy * cp).normalize();
        const start = new THREE.Vector3().copy(origin).addScaledVector(d, 2.2);
        const len = P.range * rand(0.72, 1.0);
        const end = new THREE.Vector3().copy(start).addScaledVector(d, len);
        // 높이 보정(땅 아래로는 절단 안 됨 — 어차피 셀은 y>0)
        const res = this.destruction.cutAlongSegment(start, end, P.width, {
          force: D.force, debris: D.debris, dust: D.dust, kind: 'cut', dir: d
        });
        // 참격 비주얼 (경로 여러 곳에 크레센트)
        const nFx = 3;
        for (let k = 0; k < nFx; k++) {
          const dst = len * (0.25 + 0.7 * ((k + Math.random() * 0.5) / nFx));
          const pos = new THREE.Vector3().copy(start).addScaledVector(d, dst);
          const ang = rand(-0.5, 0.5) + (d.x > 0 ? 0.25 : -0.25) + Math.PI * 0.5 * (Math.random() < 0.5 ? 1 : 0);
          this.spawnSlashFx(pos, 0xfff6f2, tech.color2, rand(9, 17) * (k === nFx - 1 ? 1.2 : 1), rand(1.3, 2.4), ang, 0.28);
        }
        // 경로 위 불꽃
        for (let k = 0; k < 14; k++) {
          const t = rand(0.05, 1) * len;
          const px = start.x + d.x * t, py = Math.max(0.4, start.y + d.y * t), pz = start.z + d.z * t;
          this.destruction.spawnGlow(px, py, pz, { color: k % 2 ? 0xffffff : tech.color2, vx: rand(-3, 3), vy: rand(-1, 4), vz: rand(-3, 3), life: rand(0.25, 0.6), size0: rand(0.35, 0.8), size1: 0.03, alpha: 0.95, drag: 2, gravity: 0 });
        }
        if (i > 0) this.audio.slash(1.15);
        this.player.addShake(0.1);
        void res;
      });
    }
  }

  /* ------------------------- 팔 (捌) ------------------------- */
  _cast_cleave(tech) {
    const aim = this.player.getAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone();
    const P = tech.params, D = tech.destruction;

    // 조준 대상 지점 (최대 range, 지면 위로 보정)
    const center = this._targetPoint(origin, dir, P.range, 1.4);
    // 바라보는 곳에 건물이 없으면 조금 더 앞까지
    if (this.world.isFreeSpot(center.x, center.z, 1.5, 4)) {
      const c2 = this._targetPoint(origin, dir, P.range * 0.55, 1.4);
      center.copy(c2);
    }

    this.player.playCastPose(tech.pose, tech.color, 0.9);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, 0.2);
    this.player.addShake(tech.camera.shake);

    for (let h = 0; h < P.hits; h++) {
      this._after(h * P.interval, () => {
        // 대상 주변을 가로지르는 난도질 선분들
        const axes = [
          new THREE.Vector3(rand(-1, 1), rand(-0.8, 0.8), rand(-1, 1)).normalize(),
          new THREE.Vector3(rand(-1, 1), rand(-0.6, 0.6), rand(-1, 1)).normalize()
        ];
        for (const ax of axes) {
          const len = rand(7, 12);
          const p0 = new THREE.Vector3().copy(center).addScaledVector(ax, -len / 2);
          const p1 = new THREE.Vector3().copy(center).addScaledVector(ax, len / 2);
          p0.y = Math.max(0.5, p0.y); p1.y = Math.max(0.5, p1.y);
          this.destruction.cutAlongSegment(p0, p1, 1.5, {
            force: D.force, debris: D.debris, dust: D.dust, kind: 'cleave'
          });
          // 참격 비주얼
          const ang = Math.atan2(ax.y, ax.x) * 0.5 + rand(-0.6, 0.6);
          this.spawnSlashFx(new THREE.Vector3().copy(center).addScaledVector(ax, rand(-1.5, 1.5)), 0xffffff, tech.color2, len * 1.05, rand(1.6, 2.8), ang, 0.24);
        }
        // 붉은 불똥
        for (let k = 0; k < 10; k++) {
          this.destruction.spawnGlow(center.x + rand(-3, 3), Math.max(0.4, center.y + rand(-3, 3)), center.z + rand(-3, 3), {
            color: k % 2 ? 0xffffff : 0xff4b5c, vx: rand(-7, 7), vy: rand(-2, 8), vz: rand(-7, 7),
            life: rand(0.3, 0.65), size0: rand(0.4, 0.9), size1: 0.04, alpha: 1, drag: 2.2, gravity: 1
          });
        }
        this.audio.slash(0.95 + h * 0.03);
        this.player.addShake(0.16);
        if (h === P.hits - 1) {
          // 마무리: 중심 붕괴
          this.destruction.blastSphere(center, D.radius * 0.72, { force: 20, debris: 1.4, dust: 1.0, kind: 'cleave' });
          this.destruction.spawnFlash(center, 0.8, 5, 0xffd7d2, 0.22, 0.85);
          this.destruction.spawnRing(center, 0.6, D.radius * 1.7, tech.color, 0.5, 0.85);
          this.player.addShake(0.35);
        }
      });
    }
  }

  /* ------------------------- 개 (開) ------------------------- */
  _cast_fuga(tech) {
    const aim = this.player.getAim(this._o, this._d);
    const origin = this._o.clone();
    const dir = this._d.clone();
    const P = tech.params, D = tech.destruction;
    const castT = P.castTime;

    this.player.playCastPose(tech.pose, tech.color, castT + 0.5);
    this.audio.play(tech.sound);
    this.player.kickFov(tech.camera.fov, castT + 0.3);
    this.player.addShake(0.15);

    // 화살(불꽃) 비주얼
    const arrow = new THREE.Group();
    const shaft = this._makeBeam(0xffb14a, 0.95);
    shaft.scale.set(0.16, 0.16, 2.0);
    arrow.add(shaft);
    const tip = this._makeOrb(0xff7a1a, 0xffe9bf, 1);
    tip.scale.setScalar(0.45);
    tip.position.z = -2.0;
    arrow.add(tip);
    const halo = this._makeOrb(0xff7a1a, 0xffe0a3, 0.55);
    halo.scale.setScalar(1.2);
    halo.position.z = -1.9;
    arrow.add(halo);
    arrow.quaternion.setFromUnitVectors(Z_AXIS, dir);
    const holdPos = new THREE.Vector3().copy(origin).addScaledVector(dir, 1.5);
    holdPos.y -= 0.12;
    arrow.position.copy(holdPos);
    arrow.scale.setScalar(0.01);
    this.root.add(arrow);

    let phase = 'charge';
    let t = 0;
    let travel = 0;
    let fireOrigin = new THREE.Vector3();
    let impactPos = null;
    let fade = 0;
    let trailT = 0;
    const self = this;

    const fx = {
      update: (dt) => {
        t += dt;
        if (phase === 'charge') {
          const k = Math.min(1, t / castT);
          arrow.scale.setScalar(0.35 + k * 0.8);
          arrow.position.set(
            origin.x + dir.x * (1.4 + k * 0.4),
            origin.y + dir.y * (1.4 + k * 0.4) - 0.1,
            origin.z + dir.z * (1.4 + k * 0.4)
          );
          tip.scale.setScalar(0.4 + Math.sin(t * 34) * 0.08 + k * 0.2);
          halo.material.uniforms.uTime.value = t * 8;
          // 불꽃 모으기
          for (let i = 0; i < 2; i++) {
            self.destruction.spawnGlow(arrow.position.x + rand(-0.6, 0.6), arrow.position.y + rand(-0.6, 0.6), arrow.position.z + rand(-0.6, 0.6), {
              color: i % 2 ? 0xffd27a : 0xff7a1a, vx: rand(-1, 1), vy: rand(0.5, 2.5), vz: rand(-1, 1),
              life: rand(0.25, 0.5), size0: rand(0.3, 0.6), size1: 0.03, alpha: 0.95, drag: 2, gravity: -2
            });
          }
          if (t >= castT) {
            phase = 'fly';
            fireOrigin = new THREE.Vector3().copy(origin).addScaledVector(dir, 2.2);
            arrow.position.copy(fireOrigin);
            arrow.scale.setScalar(1.25);
            travel = 0;
            self.player.addShake(0.2);
            self.audio.boom(0.4, { f0: 200, f1: 70, dur: 0.4, noiseF0: 3000, noiseF1: 600 });
          }
          return true;
        }

        if (phase === 'fly') {
          const step = P.speed * dt;
          travel += step;
          arrow.position.copy(fireOrigin).addScaledVector(dir, travel);
          const pos = arrow.position;
          arrow.rotation.z += dt * 3;
          // 불꽃 꼬리
          for (let i = 0; i < 3; i++) {
            self.destruction.spawnGlow(pos.x + rand(-0.35, 0.35), pos.y + rand(-0.35, 0.35), pos.z + rand(-0.35, 0.35), {
              color: i === 0 ? 0xfff0b8 : (i === 1 ? 0xffb14a : 0xff6a1a),
              vx: -dir.x * rand(2, 8) + rand(-1, 1), vy: rand(0, 2.5), vz: -dir.z * rand(2, 8) + rand(-1, 1),
              life: rand(0.3, 0.7), size0: rand(0.45, 1.0), size1: 0.05, alpha: 0.95, drag: 1.6, gravity: -1.5
            });
          }
          trailT += dt;
          if (trailT > 0.05) {
            trailT = 0;
            self.destruction.spawnDust(pos.x, pos.y, pos.z, { color: 0x6b5f57, life: rand(0.7, 1.2), size0: 0.9, size1: 3.6, alpha: 0.35, drag: 1.2, gravity: 0.4 });
          }
          // 착탄 판정
          const hitGround = pos.y <= 0.6;
          const hitStruct = !hitGround && !self.world.isFreeSpot(pos.x, pos.z, 0.4, pos.y + 0.4);
          if (hitGround || hitStruct || travel >= P.maxDist) {
            impactPos = pos.clone();
            if (impactPos.y < 1.2) impactPos.y = 1.2;
            self._fugaExplode(impactPos, tech, dir);
            phase = 'fade';
            fade = 0;
            arrow.visible = false;
          }
          return true;
        }

        // fade
        fade += dt;
        return fade < 2.6; // 폭발 잔열은 _fugaExplode의 타이머가 처리
      },
      dispose: () => {
        self.root.remove(arrow);
        shaft.material.dispose(); tip.material.dispose(); halo.material.dispose();
      }
    };
    this.effects.push(fx);
  }

  _fugaExplode(pos, tech, dir) {
    const D = tech.destruction;
    const R = tech.params.explosionRadius;
    const self = this;

    this.destruction.blastSphere(pos, R, { force: D.force, debris: D.debris, dust: D.dust, dir, kind: 'fireball' });
    const g = { x: pos.x, y: 0, z: pos.z };
    this.destruction.scorch(g, 13);
    this.destruction.crater(g, 8);
    this.destruction.spawnFlash(pos, 2.5, 18, 0xffd28a, 0.5, 1.0);
    this.destruction.spawnFlash(pos, 1.5, 10, 0xff7a1a, 0.32, 0.95);
    this.destruction.spawnFlash(pos, 1.0, 6, 0xfff6dc, 0.2, 1.0);
    this.destruction.spawnRing(pos, 2, R * 1.25, 0xff8a2a, 0.95, 0.95);
    this.destruction.spawnRing(pos, 1, R * 0.9, 0xffd68a, 0.7, 0.85);
    this.destruction.spawnRing({ x: pos.x, y: 0.12, z: pos.z }, 2, R * 1.55, 0xff6a1a, 1.15, 0.7);

    // 불기둥 + 연기
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * Math.PI * 2, b = rand(-0.5, 1.2);
      const sp = rand(6, 30);
      this.destruction.spawnGlow(pos.x + rand(-2, 2), Math.max(0.4, pos.y + rand(-1.5, 2)), pos.z + rand(-2, 2), {
        color: i % 3 === 0 ? 0xfff2c2 : (i % 3 === 1 ? 0xffb14a : 0xff6420),
        vx: Math.cos(a) * sp, vy: b * sp * 0.7 + 5, vz: Math.sin(a) * sp,
        life: rand(0.5, 1.5), size0: rand(0.8, 2.2), size1: 0.06, alpha: 1, drag: 1.8, gravity: 4
      });
    }
    for (let i = 0; i < 26; i++) {
      this.destruction.spawnDust(pos.x + rand(-6, 6), rand(1, 5), pos.z + rand(-6, 6), {
        color: 0x3a3532, life: rand(1.6, 3.4), size0: rand(2.5, 4), size1: rand(9, 16), alpha: 0.6, vy: rand(1.2, 3.2), drag: 1.0, gravity: 0.5
      });
    }
    // 잔열: 몇 초간 불꽃/연기 지속
    let emberT = 0;
    const emberFx = {
      update: (dt) => {
        emberT += dt;
        if (emberT > 2.8) return false;
        const k = 1 - emberT / 2.8;
        if (Math.random() < 0.8) {
          self.destruction.spawnGlow(pos.x + rand(-4, 4) * k, rand(0.4, 2.5), pos.z + rand(-4, 4) * k, {
            color: Math.random() < 0.5 ? 0xffa53a : 0xff5a1a, vx: rand(-1, 1), vy: rand(1.5, 4.5), vz: rand(-1, 1),
            life: rand(0.4, 0.9), size0: rand(0.5, 1.3), size1: 0.04, alpha: 0.9 * k + 0.1, drag: 1.2, gravity: -1
          });
        }
        if (Math.random() < 0.5) {
          self.destruction.spawnDust(pos.x + rand(-2.5, 2.5), rand(1.5, 4), pos.z + rand(-2.5, 2.5), {
            color: 0x4a4542, life: rand(1.4, 2.6), size0: 1.6, size1: rand(5, 9), alpha: 0.4 * k, vy: rand(1.4, 3), drag: 0.8, gravity: 0.5
          });
        }
        return true;
      },
      dispose: () => {}
    };
    this.effects.push(emberFx);

    this.player.addShake(1.25);
    this.player.kickFov(6, 0.1);
    this.audio.boom(1.15, { f0: 100, f1: 22, dur: 1.8, noiseF0: 2400, noiseF1: 60 });
  }

  /* ================================================================ */
  /*  도메인 업데이트 / 종료                                            */
  /* ================================================================ */
  _updateDomain(dt) {
    const d = this.domain;
    if (!d) return;

    if (d.type === 'void') {
      d.startT += dt;
      d.mat.uniforms.uTime.value += dt;
      const grow = Math.min(1, d.startT / 0.9);
      const growEase = 1 - Math.pow(1 - grow, 3);
      d.dome.scale.setScalar(Math.max(0.05, d.radius * growEase));
      d.innerGlow.material.uniforms.uTime.value += dt;

      if (!d.ending) {
        d.timer -= dt;
        d.mat.uniforms.uFade.value = Math.min(1, d.startT / 0.35);
        d.innerGlow.material.uniforms.uOpacity.value = 0.12 * growEase;

        d.pulseT -= dt;
        if (d.pulseT <= 0) {
          d.pulseT = 1.5;
          const p = this.player.getPosition();
          this.destruction.spawnRing({ x: d.center.x, y: 0.15, z: d.center.z }, d.radius * 0.25, d.radius, 0x8a6bff, 1.4, 0.45);
          this.destruction.spawnRing({ x: p.x, y: p.y + 0.1, z: p.z }, 1.2, 9, 0xb79bff, 1.0, 0.5);
          // 별가루
          for (let i = 0; i < 12; i++) {
            const a = Math.random() * Math.PI * 2;
            const rr = rand(3, 20);
            this.destruction.spawnGlow(d.center.x + Math.cos(a) * rr, rand(0.5, 9), d.center.z + Math.sin(a) * rr, {
              color: i % 2 ? 0xbfa4ff : 0xffffff, vx: rand(-0.5, 0.5), vy: rand(0.5, 2.5), vz: rand(-0.5, 0.5),
              life: rand(1.2, 2.6), size0: rand(0.3, 0.8), size1: 0.03, alpha: 0.9, drag: 0.4, gravity: 0.1
            });
          }
        }
        d.stunT -= dt;
        if (d.stunT <= 0) {
          d.stunT = 1.8;
          this.destruction.onHitBosses && this.destruction.onHitBosses(d.center, d.radius, { kind: 'void', force: 0 });
        }

        if (d.timer <= 0) {
          d.ending = true;
          d.fade = 0;
        }
      } else {
        d.fade += dt;
        const k = Math.min(1, d.fade / 0.8);
        d.mat.uniforms.uFade.value = 1 - k;
        d.innerGlow.material.uniforms.uOpacity.value = 0.12 * (1 - k);
        if (k >= 1) {
          this._disposeDomain();
        }
      }
      return;
    }

    if (d.type === 'shrine') {
      // 신사 등장 애니메이션
      if (d.riseT < 1.25) {
        d.riseT += dt;
        const k = Math.min(1, d.riseT / 1.2);
        const ease = 1 - Math.pow(1 - k, 3);
        d.shrine.position.y = -18 + ease * 18;
        if (Math.random() < 0.6) {
          this.destruction.spawnDust(d.center.x + rand(-10, 10), rand(0.5, 3), d.center.z + rand(-10, 10), {
            color: 0x5c4a44, life: rand(1.2, 2.4), size0: 2.5, size1: rand(8, 13), alpha: 0.55, vy: rand(0.6, 2), drag: 1.2, gravity: 0.3
          });
        }
      }
      const curY = d.shrine.position.y;

      if (!d.ending) {
        d.timer -= dt;

        // 연속 참격
        d.slashT -= dt;
        if (d.slashT <= 0) {
          d.slashT = d.tech.params.slashInterval;
          this._shrineSlashTick(d);
        }
        // 주령 경직/타격
        d.stunT -= dt;
        if (d.stunT <= 0) {
          d.stunT = 1.1;
          this.destruction.onHitBosses && this.destruction.onHitBosses(d.center, d.radius, { kind: 'shrine', force: 16 });
        }
        // 불씨
        d.emberT -= dt;
        if (d.emberT <= 0) {
          d.emberT = 0.08;
          const a = Math.random() * Math.PI * 2;
          const rr = rand(4, 26);
          this.destruction.spawnGlow(d.center.x + Math.cos(a) * rr, rand(0.5, 3), d.center.z + Math.sin(a) * rr, {
            color: Math.random() < 0.5 ? 0xff5a3c : 0xffb199, vx: rand(-0.5, 0.5), vy: rand(1.2, 3.2), vz: rand(-0.5, 0.5),
            life: rand(0.8, 1.8), size0: rand(0.25, 0.6), size1: 0.03, alpha: 0.85, drag: 0.5, gravity: -1
          });
        }

        if (d.timer <= 0) {
          d.ending = true;
          d.fade = 0;
          if (d.audioHandle) { try { d.audioHandle.stop(); } catch (e) { /* noop */ } }
        }
      } else {
        d.fade += dt;
        const k = Math.min(1, d.fade / 1.1);
        d.shrine.position.y = curY - dt * 16 * (0.4 + k);
        if (Math.random() < 0.7) {
          this.destruction.spawnDust(d.center.x + rand(-10, 10), rand(0.3, 3), d.center.z + rand(-10, 10), {
            color: 0x3a2f2c, life: rand(1.0, 2.0), size0: 2.5, size1: rand(7, 12), alpha: 0.5, vy: rand(0.5, 1.8), drag: 1.2, gravity: 0.3
          });
        }
        if (k >= 1) this._disposeDomain();
      }
    }
  }

  _shrineSlashTick(d) {
    const R = d.radius;
    const center = d.center;
    const playerPos = this.player.getPosition();

    // 영역 내 살아있는 건물 셀 중 무작위 1~2곳에 교차 참격
    let done = 0;
    const tries = 14;
    for (let i = 0; i < tries && done < 2; i++) {
      const cell = this.world.cells[Math.floor(Math.random() * this.world.cells.length)];
      if (!cell || !cell.alive) continue;
      const dx = cell.x - center.x, dz = cell.z - center.z;
      if (dx * dx + dz * dz > R * R) continue;
      if (cell.y > 45) continue;
      this._shrineCutAt(cell.x, Math.max(1.5, cell.y + rand(-2, 2)), cell.z, d.tech);
      done++;
    }
    // 가끔 플레이어 주변에도 참격
    if (Math.random() < 0.5) {
      const a = Math.random() * Math.PI * 2;
      const rr = rand(4, 14);
      this._shrineCutAt(playerPos.x + Math.cos(a) * rr, rand(1.5, 4), playerPos.z + Math.sin(a) * rr, d.tech);
    }
    // 가끔 주령 근처
    const bosses = this.hooks.getBosses ? this.hooks.getBosses(playerPos, R) : [];
    for (const b of bosses) {
      if (Math.random() < 0.45) {
        const bp = b.group.position;
        this._shrineCutAt(bp.x, bp.y + 2.5, bp.z, d.tech);
      }
    }
    this.audio.slash(0.9 + Math.random() * 0.3);
    this.player.addShake(0.08);
  }

  _shrineCutAt(x, y, z, tech) {
    // 수직 또는 대각 참격
    const vertical = Math.random() < 0.65;
    let ax, ay, az;
    if (vertical) {
      const a = Math.random() * Math.PI * 2;
      ax = Math.cos(a); ay = rand(-0.25, 0.25); az = Math.sin(a);
    } else {
      const a = Math.random() * Math.PI * 2;
      ax = Math.cos(a); ay = rand(-0.7, 0.7); az = Math.sin(a);
    }
    const len = rand(9, 14);
    const p0 = new THREE.Vector3(x - ax * len / 2, Math.max(0.4, y - ay * len / 2), z - az * len / 2);
    const p1 = new THREE.Vector3(x + ax * len / 2, Math.max(0.4, y + ay * len / 2), z + az * len / 2);
    const dir = new THREE.Vector3(ax, ay, az).normalize();
    this.destruction.cutAlongSegment(p0, p1, 1.35, { force: 16, debris: 1.3, dust: 1.0, kind: 'shrine', dir: { x: dir.x, y: dir.y, z: dir.z } });

    // 참격 이펙트 (붉은/흰색)
    const ang = rand(-1.2, 1.2) + (vertical ? 0 : Math.PI / 2 * 0.6);
    const slashPos = new THREE.Vector3(x, y, z);
    this.spawnSlashFx(slashPos, 0xffffff, 0xff7a6a, len, rand(1.6, 2.6), ang, 0.24);
    this.spawnSlashFx(slashPos, 0xffd9d4, 0xff3b30, len * 0.75, rand(1.2, 2.0), ang + rand(0.4, 1.1), 0.26);
    for (let k = 0; k < 12; k++) {
      this.destruction.spawnGlow(x + rand(-2.5, 2.5), Math.max(0.4, y + rand(-2.5, 2.5)), z + rand(-2.5, 2.5), {
        color: k % 2 ? 0xffffff : 0xff5544, vx: rand(-5, 5), vy: rand(-1, 6), vz: rand(-5, 5),
        life: rand(0.25, 0.6), size0: rand(0.35, 0.8), size1: 0.03, alpha: 0.95, drag: 2, gravity: 1
      });
    }
    if (Math.random() < 0.35) {
      this.destruction.spawnDust(x + rand(-1.5, 1.5), y + rand(-1, 1), z + rand(-1.5, 1.5), { color: 0x9c8f88, life: rand(0.8, 1.5), size0: 1.2, size1: 5, alpha: 0.45 });
    }
  }

  _endDomain() {
    const d = this.domain;
    if (!d) return;
    if (d.ending) return;
    d.ending = true;
    d.fade = 0;
    d.timer = 0;
    if (d.audioHandle) { try { d.audioHandle.stop(); } catch (e) { /* noop */ } }
  }

  _disposeDomain() {
    const d = this.domain;
    if (!d) return;
    if (d.type === 'void') {
      this.root.remove(d.dome);
      this.root.remove(d.innerGlow);
      d.mat.dispose();
      d.innerGlow.material.dispose();
    } else if (d.type === 'shrine') {
      this.root.remove(d.shrine);
      d.shrine.traverse((o) => {
        if (o.isMesh) {
          o.geometry.dispose();
          if (o.material && o.material.dispose) o.material.dispose();
        }
      });
    }
    this.domain = null;
    if (this.rendererEngine) this.rendererEngine.setMood(null);
    this.hooks.onDomain && this.hooks.onDomain(null);
  }

  /* ================================================================ */
  /*  업데이트 / 리셋                                                  */
  /* ================================================================ */
  update(dt) {
    // 예약 타이머
    if (this.timers.length) {
      const due = [];
      for (let i = this.timers.length - 1; i >= 0; i--) {
        const tm = this.timers[i];
        tm.t -= dt;
        if (tm.t <= 0) {
          this.timers.splice(i, 1);
          due.push(tm.fn);
        }
      }
      // 역순 회수 → 시간순 실행
      for (let i = due.length - 1; i >= 0; i--) {
        try { due[i](); } catch (err) { console.error('[Technique timer]', err); }
      }
    }

    // 이펙트
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      let alive = true;
      try { alive = fx.update(dt); } catch (err) { console.error('[Technique fx]', err); alive = false; }
      if (!alive) {
        try { fx.dispose && fx.dispose(); } catch (err) { /* noop */ }
        this.effects.splice(i, 1);
      }
    }

    this._updateInfinity(dt);
    this._updateDomain(dt);
  }

  reset() {
    // 타이머/이펙트 정리
    this.timers = [];
    for (const fx of this.effects) { try { fx.dispose && fx.dispose(); } catch (e) { /* noop */ } }
    this.effects = [];
    if (this.infinity) {
      this.root.remove(this.infinity.mesh);
      this.infinity.mat.dispose();
      this.infinity.inner.material.dispose();
      this.infinity = null;
    }
    if (this.domain) this._disposeDomain();
    if (this.rendererEngine) this.rendererEngine.setMood(null);
    this.hooks.onDomain && this.hooks.onDomain(null);
  }
}
