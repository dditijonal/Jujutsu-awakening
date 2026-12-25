/*
 * JUJUTSU: AWAKENING — 렌더링 엔진 (Three.js)
 * ============================================================
 * - ACES Filmic 톤매핑 + sRGB 출력
 * - 절차적 하늘 셰이더(그라데이션 + 태양 + 구름), 안개, 방향성 그림자
 * - 화질 프리셋 Low / Medium / High (iPad 발열·프레임에 맞춰 조절)
 * - 영역전개 분위기(무량공처=보라 우주 / 복마어주자=핏빛)를 부드럽게 보간
 */
import * as THREE from '../vendor/three.js';

export const QUALITY_PRESETS = {
  low: {
    label: 'Low (배터리 절약)',
    pixelRatioCap: 1.15,
    shadowMapSize: 1024,
    skyDetail: 0.55,
    fogNear: 90,
    fogFar: 420,
    debrisScale: 0.55,
    dustScale: 0.55,
    maxLights: 0
  },
  medium: {
    label: 'Medium (추천 · iPad)',
    pixelRatioCap: 1.6,
    shadowMapSize: 2048,
    skyDetail: 0.85,
    fogNear: 130,
    fogFar: 540,
    debrisScale: 0.8,
    dustScale: 0.8,
    maxLights: 1
  },
  high: {
    label: 'High (최고 화질)',
    pixelRatioCap: 2.0,
    shadowMapSize: 4096,
    skyDetail: 1.0,
    fogNear: 170,
    fogFar: 680,
    debrisScale: 1.0,
    dustScale: 1.0,
    maxLights: 2
  }
};

const SKY_VERT = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const SKY_FRAG = /* glsl */`
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uSunDir;
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uCloudColor;
  uniform float uTime;
  uniform float uDetail;
  uniform float uSunIntensity;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      if (float(i) >= 4.0 * uDetail + 0.5) break;
      v += a * noise(p);
      p = p * 2.03 + vec2(17.3, 9.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = clamp(dir.y, -1.0, 1.0);

    // 하늘 그라데이션
    float up = pow(clamp(h, 0.0, 1.0), 0.48);
    vec3 sky = mix(uHorizon, uTop, up);
    sky = mix(uGround, sky, smoothstep(-0.08, 0.02, h));

    // 태양 원반 + 후광
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    float disc = smoothstep(0.9993, 0.9998, sunDot);
    float halo = pow(sunDot, 36.0) * 0.42 + pow(sunDot, 5.0) * 0.16;
    sky += uSunIntensity * (disc * vec3(1.0, 0.96, 0.86) * 2.6 + halo * vec3(1.0, 0.82, 0.6));

    // 구름 (평면 투영 + fbm 스크롤)
    if (h > 0.015) {
      vec2 uv = dir.xz / (dir.y + 0.22);
      uv *= 1.25;
      uv += vec2(uTime * 0.006, uTime * 0.002);
      float n = fbm(uv * 1.4);
      float n2 = fbm(uv * 3.3 + 4.0);
      float cloud = smoothstep(0.52, 0.86, n * 0.72 + n2 * 0.34);
      cloud *= smoothstep(0.015, 0.16, h);
      float shade = smoothstep(0.35, 0.95, n2);
      vec3 cc = mix(uCloudColor * 0.72, uCloudColor * 1.12, shade);
      cc += pow(sunDot, 8.0) * 0.25 * vec3(1.0, 0.85, 0.7);
      sky = mix(sky, cc, cloud * 0.82);
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

function lerpHexColor(target, a, b, t) {
  target.r = a.r + (b.r - a.r) * t;
  target.g = a.g + (b.g - a.g) * t;
  target.b = a.b + (b.b - a.b) * t;
}

export class RendererEngine {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance'
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x0b1220, 1);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x9db6d2, 130, 540);

    this.camera = new THREE.PerspectiveCamera(72, 1, 0.08, 1500);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.set(0, 1.68, 8);
    this.scene.add(this.camera); // 1인칭 손 모델이 카메라의 자식으로 렌더되려면 씬에 포함되어야 함

    // ---- 태양 / 조명 ----
    this.sunDir = new THREE.Vector3(0.42, 0.72, 0.30).normalize();
    this.base = {
      fogColor: new THREE.Color(0x9db6d2),
      fogNear: 130,
      fogFar: 540,
      skyTop: new THREE.Color(0x1e4f9c),
      skyHorizon: new THREE.Color(0xcfe2f3),
      ground: new THREE.Color(0x5b6470),
      cloud: new THREE.Color(0xffffff),
      exposure: 1.06,
      sunIntensity: 2.7,
      hemiIntensity: 0.9
    };
    // 영역전개 분위기 목표값 (보간용)
    this.moodTarget = this._moodPreset(null);
    this.moodCurrent = this._moodPreset(null);

    this.hemi = new THREE.HemisphereLight(0xcfe2ff, 0x3c3f4a, this.base.hemiIntensity);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff0da, this.base.sunIntensity);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.camera.near = 5;
    this.sun.shadow.camera.far = 360;
    this.sun.shadow.camera.left = -75;
    this.sun.shadow.camera.right = 75;
    this.sun.shadow.camera.top = 75;
    this.sun.shadow.camera.bottom = -75;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // 반대편의 약한 하늘빛 필 라이트 (그림자 없음)
    this.fill = new THREE.DirectionalLight(0x8fb6ff, 0.45);
    this.fill.position.set(-40, 60, -50);
    this.scene.add(this.fill);

    // ---- 하늘 돔 ----
    this.skyUniforms = {
      uSunDir: { value: this.sunDir.clone() },
      uTop: { value: this.base.skyTop.clone() },
      uHorizon: { value: this.base.skyHorizon.clone() },
      uGround: { value: this.base.ground.clone() },
      uCloudColor: { value: this.base.cloud.clone() },
      uTime: { value: 0 },
      uDetail: { value: 0.85 },
      uSunIntensity: { value: 1.0 }
    };
    const skyGeo = new THREE.SphereGeometry(900, 40, 24);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    });
    this.sky = new THREE.Mesh(skyGeo, skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);

    this._quality = QUALITY_PRESETS[settings.quality] || QUALITY_PRESETS.medium;
    this._resolutionScale = 1;
    this.width = 1;
    this.height = 1;
    this._shadowFocus = new THREE.Vector3();
    this._moodName = null;

    this.applyQuality(settings.quality || 'medium', settings.shadows !== false);
    this.resize();
  }

  _moodPreset(name) {
    const b = this.base;
    if (!b) return null;
    if (name === 'void') {
      return {
        fogColor: new THREE.Color(0x07031a),
        fogNear: 12,
        fogFar: 190,
        skyTop: new THREE.Color(0x03010c),
        skyHorizon: new THREE.Color(0x2a1466),
        ground: new THREE.Color(0x0a0620),
        cloud: new THREE.Color(0x9f86ff),
        exposure: 1.18,
        sunIntensity: 1.2,
        hemiIntensity: 0.42
      };
    }
    if (name === 'shrine') {
      return {
        fogColor: new THREE.Color(0x2a0508),
        fogNear: 16,
        fogFar: 240,
        skyTop: new THREE.Color(0x120103),
        skyHorizon: new THREE.Color(0x7a0d14),
        ground: new THREE.Color(0x1b0305),
        cloud: new THREE.Color(0xff5a4a),
        exposure: 0.98,
        sunIntensity: 1.5,
        hemiIntensity: 0.45
      };
    }
    return {
      fogColor: b.fogColor.clone(),
      fogNear: this._quality ? this._quality.fogNear : b.fogNear,
      fogFar: this._quality ? this._quality.fogFar : b.fogFar,
      skyTop: b.skyTop.clone(),
      skyHorizon: b.skyHorizon.clone(),
      ground: b.ground.clone(),
      cloud: b.cloud.clone(),
      exposure: b.exposure,
      sunIntensity: b.sunIntensity,
      hemiIntensity: b.hemiIntensity
    };
  }

  /** 'void' | 'shrine' | null */
  setMood(name) {
    const mood = name || null;
    if (mood === this._moodName) return;
    this._moodName = mood;
    this.moodTarget = this._moodPreset(mood);
  }

  get mood() { return this._moodName; }

  applyQuality(level, shadowsOn) {
    const q = QUALITY_PRESETS[level] || QUALITY_PRESETS.medium;
    this._quality = q;
    this.settings.quality = level;
    const shadows = shadowsOn !== undefined ? shadowsOn : this.settings.shadows;
    this.renderer.shadowMap.enabled = !!shadows;
    this.sun.castShadow = !!shadows;
    const size = q.shadowMapSize;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
    }
    this.skyUniforms.uDetail.value = q.skyDetail;
    this.renderer.shadowMap.needsUpdate = true;
    // 현재 분위기가 일반 하늘이면 안개 거리 갱신
    if (!this._moodName) {
      this.moodTarget = this._moodPreset(null);
      this.base.fogNear = q.fogNear;
      this.base.fogFar = q.fogFar;
    }
    this.setResolutionScale(this._resolutionScale);
  }

  get quality() { return this._quality; }

  setResolutionScale(scale) {
    this._resolutionScale = Math.max(0.5, Math.min(1, scale));
    const dpr = Math.min(window.devicePixelRatio || 1, this._quality.pixelRatioCap);
    this.renderer.setPixelRatio(dpr * this._resolutionScale);
    this.resize();
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = parent ? Math.max(1, parent.clientWidth) : window.innerWidth;
    const h = parent ? Math.max(1, parent.clientHeight) : window.innerHeight;
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  /** 그림자 카메라를 플레이어 주변으로 이동 */
  updateShadowFocus(pos) {
    this._shadowFocus.copy(pos);
    this.sun.target.position.set(pos.x, Math.max(0, pos.y - 2), pos.z);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 150);
    this.sun.target.updateMatrixWorld();
  }

  /** 매 프레임 호출: 하늘 시간, 분위기 보간, 하늘 위치 */
  update(dt) {
    this.skyUniforms.uTime.value += dt;
    this.sky.position.copy(this.camera.position);

    const c = this.moodCurrent;
    const t = this.moodTarget;
    const k = Math.min(1, dt * 2.4);
    if (t) {
      lerpHexColor(c.fogColor, c.fogColor, t.fogColor, k);
      lerpHexColor(c.skyTop, c.skyTop, t.skyTop, k);
      lerpHexColor(c.skyHorizon, c.skyHorizon, t.skyHorizon, k);
      lerpHexColor(c.ground, c.ground, t.ground, k);
      lerpHexColor(c.cloud, c.cloud, t.cloud, k);
      c.fogNear += (t.fogNear - c.fogNear) * k;
      c.fogFar += (t.fogFar - c.fogFar) * k;
      c.exposure += (t.exposure - c.exposure) * k;
      c.sunIntensity += (t.sunIntensity - c.sunIntensity) * k;
      c.hemiIntensity += (t.hemiIntensity - c.hemiIntensity) * k;

      this.scene.fog.color.copy(c.fogColor);
      this.scene.fog.near = c.fogNear;
      this.scene.fog.far = c.fogFar;
      this.renderer.toneMappingExposure = c.exposure;
      this.sun.intensity = c.sunIntensity;
      this.hemi.intensity = c.hemiIntensity;
      this.skyUniforms.uTop.value.copy(c.skyTop);
      this.skyUniforms.uHorizon.value.copy(c.skyHorizon);
      this.skyUniforms.uGround.value.copy(c.ground);
      this.skyUniforms.uCloudColor.value.copy(c.cloud);
      this.renderer.setClearColor(c.fogColor, 1);
    }
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    try {
      this.renderer.dispose();
    } catch (e) { /* noop */ }
  }
}
