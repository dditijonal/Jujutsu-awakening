/*
 * JUJUTSU: AWAKENING — 렌더링 엔진 (Three.js) · v3.0.0
 * ============================================================
 * - ACES Filmic 톤매핑 + sRGB 출력
 * - 절차적 하늘 셰이더(대기 산란 + 태양 + 구름), FogExp2(사실적인 지수 안개), 방향성 그림자
 * - 3점 조명(태양 키라이트 + 하늘 필 + 림라이트) + HemisphereLight 균형
 * - PMREMGenerator 절차적 환경맵 → 유리·금속·젖은 아스팔트 반사 리얼리티 대폭 향상
 * - 후처리: EffectComposer + UnrealBloomPass + OutputPass (CDN 동적 import, 실패 시 자동 폴백)
 *   · 화질 프리셋 Low 에서는 블룸 OFF(직접 렌더)로 iPad 성능 보호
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
    fogDensity: 0.0036,
    debrisScale: 0.55,
    dustScale: 0.55,
    maxLights: 0,
    fxLights: 1,
    bloom: false,
    bloomStrength: 0,
    bloomRadius: 0.4,
    bloomThreshold: 0.82
  },
  medium: {
    label: 'Medium (추천 · iPad)',
    pixelRatioCap: 1.6,
    shadowMapSize: 2048,
    skyDetail: 0.85,
    fogDensity: 0.0028,
    debrisScale: 0.8,
    dustScale: 0.8,
    maxLights: 1,
    fxLights: 3,
    bloom: true,
    bloomStrength: 0.52,
    bloomRadius: 0.55,
    bloomThreshold: 0.8
  },
  high: {
    label: 'High (최고 화질)',
    pixelRatioCap: 2.0,
    shadowMapSize: 4096,
    skyDetail: 1.0,
    fogDensity: 0.0022,
    debrisScale: 1.0,
    dustScale: 1.0,
    maxLights: 2,
    fxLights: 5,
    bloom: true,
    bloomStrength: 0.78,
    bloomRadius: 0.62,
    bloomThreshold: 0.76
  }
};

/* v3.0.0 — 시네마틱 조명 프리셋 (설정 메뉴: 황혼 / 밤 / 주간 · 기본값: 황혼=시부야 블루아워) */
export const LIGHTING_PRESETS = {
  dusk: {
    id: 'dusk',
    label: '황혼 (시부야 블루아워)',
    sunDir: { x: 0.34, y: 0.10, z: -0.86 },
    sunColor: 0xff8a4c, sunIntensity: 2.25,
    hemiSky: 0x6d7fe0, hemiGround: 0x241a34, hemiIntensity: 0.66,
    fillColor: 0x5f7dff, fillIntensity: 0.5,
    rimColor: 0xff7a8a, rimIntensity: 0.55,
    skyTop: 0x0a0f34, skyHorizon: 0xff8a5c, ground: 0x161020, cloud: 0xff9d86,
    fogColor: 0x3b2a4c, fogDensity: 0.0038,
    exposure: 1.08, envIntensity: 0.62, sunDisc: 1.0,
    bloomBoost: 1.35,
    windowGlow: 2.1, lampGlow: 2.8, neon: 2.2, wetness: 0.85, haloOpacity: 0.9, puddleOpacity: 0.62
  },
  night: {
    id: 'night',
    label: '밤',
    sunDir: { x: -0.28, y: 0.36, z: -0.70 },
    sunColor: 0x9fb6ff, sunIntensity: 0.75,
    hemiSky: 0x2a3a7a, hemiGround: 0x0c0e18, hemiIntensity: 0.42,
    fillColor: 0x4057c8, fillIntensity: 0.32,
    rimColor: 0x8fa8ff, rimIntensity: 0.35,
    skyTop: 0x03040f, skyHorizon: 0x15204c, ground: 0x080a14, cloud: 0x39446e,
    fogColor: 0x0d1226, fogDensity: 0.0046,
    exposure: 1.22, envIntensity: 0.42, sunDisc: 0.5,
    bloomBoost: 1.55,
    windowGlow: 2.7, lampGlow: 3.4, neon: 2.7, wetness: 0.95, haloOpacity: 1.0, puddleOpacity: 0.72
  },
  day: {
    id: 'day',
    label: '주간',
    sunDir: { x: 0.42, y: 0.72, z: 0.30 },
    sunColor: 0xfff0da, sunIntensity: 2.7,
    hemiSky: 0xcfe2ff, hemiGround: 0x3c3f4a, hemiIntensity: 0.8,
    fillColor: 0x8fb6ff, fillIntensity: 0.42,
    rimColor: 0xcfe0ff, rimIntensity: 0.32,
    skyTop: 0x1e4f9c, skyHorizon: 0xcfe2f3, ground: 0x5b6470, cloud: 0xffffff,
    fogColor: 0x9db6d2, fogDensity: 0.0028,
    exposure: 1.06, envIntensity: 0.62, sunDisc: 1.0,
    bloomBoost: 0.9,
    windowGlow: 0.7, lampGlow: 0.25, neon: 0.9, wetness: 0.25, haloOpacity: 0.12, puddleOpacity: 0.22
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
    vec3 sunN = normalize(uSunDir);
    float sunDot = max(dot(dir, sunN), 0.0);

    // ---- 대기 산란 그라데이션 (지평선 근처가 밝고 따뜻함) ----
    float up = pow(clamp(h, 0.0, 1.0), 0.46);
    vec3 sky = mix(uHorizon, uTop, up);
    // 미(微)산란: 태양 방향 지평선이 붉게 물듦 (Rayleigh/Mie 근사)
    float haze = pow(1.0 - clamp(abs(h), 0.0, 1.0), 6.0);
    sky += uSunIntensity * haze * (0.16 + 0.42 * pow(sunDot, 3.0)) * vec3(1.0, 0.72, 0.46);
    sky = mix(uGround, sky, smoothstep(-0.10, 0.025, h));

    // 태양 원반 + 후광
    float disc = smoothstep(0.9993, 0.9998, sunDot);
    float halo = pow(sunDot, 36.0) * 0.42 + pow(sunDot, 5.0) * 0.16;
    sky += uSunIntensity * (disc * vec3(1.0, 0.96, 0.86) * 2.6 + halo * vec3(1.0, 0.82, 0.6));

    // 구름 (평면 투영 + fbm 스크롤, 두 겹)
    if (h > 0.015) {
      vec2 uv = dir.xz / (dir.y + 0.22);
      uv *= 1.25;
      uv += vec2(uTime * 0.006, uTime * 0.002);
      float n = fbm(uv * 1.4);
      float n2 = fbm(uv * 3.3 + 4.0);
      float cloud = smoothstep(0.50, 0.86, n * 0.72 + n2 * 0.34);
      cloud *= smoothstep(0.015, 0.16, h);
      float shade = smoothstep(0.35, 0.95, n2);
      vec3 cc = mix(uCloudColor * 0.70, uCloudColor * 1.14, shade);
      cc += pow(sunDot, 8.0) * 0.28 * vec3(1.0, 0.85, 0.7);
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
    // 사실적인 지수 안개(FogExp2)
    this.scene.fog = new THREE.FogExp2(0x9db6d2, 0.0028);

    this.camera = new THREE.PerspectiveCamera(72, 1, 0.08, 1500);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.set(0, 1.68, 8);
    this.scene.add(this.camera);

    // ---- 태양 / 3점 조명 ----
    this.lightingName = (settings && LIGHTING_PRESETS[settings.lighting]) ? settings.lighting : 'dusk';
    this.onLightingChange = null;
    const _lp = LIGHTING_PRESETS[this.lightingName];
    this.sunDir = new THREE.Vector3(_lp.sunDir.x, _lp.sunDir.y, _lp.sunDir.z).normalize();
    this.base = {
      fogColor: new THREE.Color(0x9db6d2),
      fogDensity: 0.0028,
      skyTop: new THREE.Color(0x1e4f9c),
      skyHorizon: new THREE.Color(0xcfe2f3),
      ground: new THREE.Color(0x5b6470),
      cloud: new THREE.Color(0xffffff),
      exposure: 1.06,
      sunIntensity: 2.7,
      hemiIntensity: 0.8
    };
    this.moodTarget = this._moodPreset(null);
    this.moodCurrent = this._moodPreset(null);

    // ① 키 라이트 (태양, 그림자)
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

    // ② 필 라이트 (하늘 반대편, 그림자 없음)
    this.fill = new THREE.DirectionalLight(0x8fb6ff, 0.42);
    this.fill.position.set(-40, 60, -50);
    this.scene.add(this.fill);

    // ③ 림 라이트 (뒤쪽 윤곽, 도시 실루엣 강조)
    this.rim = new THREE.DirectionalLight(0xcfe0ff, 0.32);
    this.rim.position.set(-this.sunDir.x * 60, 34, -this.sunDir.z * 60);
    this.scene.add(this.rim);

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

    // ---- PMREM 환경맵 (절차적 하늘+도시 반사) ----
    this._buildEnvironment();

    this._quality = QUALITY_PRESETS[settings.quality] || QUALITY_PRESETS.medium;
    this._resolutionScale = 1;
    this.width = 1;
    this.height = 1;
    this._shadowFocus = new THREE.Vector3();
    this._moodName = null;

    // ---- 후처리(EffectComposer + UnrealBloomPass + OutputPass) — CDN 동적 import, 실패 시 자동 폴백 ----
    this.composer = null;
    this.bloomPass = null;
    this._postReady = false;
    this._initPostFx();

    this.applyQuality(settings.quality || 'medium', settings.shadows !== false);
    this.resize();
  }

  /** PMREMGenerator: 하늘 그라데이션 + 태양 + 도시 블록이 반사된 환경맵 */
  _buildEnvironment() {
    try {
      const c = document.createElement('canvas');
      c.width = 64; c.height = 256;
      const ctx = c.getContext('2d');
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0.0, '#1e4f9c');
      g.addColorStop(0.34, '#5d8fd0');
      g.addColorStop(0.5, '#cfe2f3');
      g.addColorStop(0.52, '#8f9aa6');
      g.addColorStop(0.7, '#4c545e');
      g.addColorStop(1.0, '#2a2d33');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 256);
      // 구름 밝은 띠
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(0, 96, 64, 24);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;

      const envScene = new THREE.Scene();
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(40, 24, 16),
        new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide })
      );
      envScene.add(dome);

      // 태양 원반 (강한 하이라이트 반사)
      const sunMesh = new THREE.Mesh(
        new THREE.SphereGeometry(3.2, 12, 10),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 7.4, 6.4) })
      );
      sunMesh.position.copy(this.sunDir).multiplyScalar(30);
      envScene.add(sunMesh);

      // 지평선의 도시 블록 실루엣 (다양한 반사 색)
      const cols = [0x2d5a8a, 0x6a7d95, 0xb9c6d6, 0x8a6a4e, 0x3a4a66, 0xdfe9f5, 0x27313f];
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2 + 0.2;
        const h = 4 + (i % 5) * 2.6;
        const m = new THREE.Mesh(
          new THREE.BoxGeometry(3.2 + (i % 3), h, 3.2),
          new THREE.MeshBasicMaterial({ color: cols[i % cols.length] })
        );
        m.position.set(Math.cos(a) * 20, -6 + h / 2, Math.sin(a) * 20);
        envScene.add(m);
      }

      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const rt = pmrem.fromScene(envScene, 0.035, 0.1, 120);
      this.scene.environment = rt.texture;
      if ('environmentIntensity' in this.scene) this.scene.environmentIntensity = 0.62;
      this.envRT = rt;
      pmrem.dispose();
      envScene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
      });
      tex.dispose();
    } catch (err) {
      console.warn('[Renderer] 환경맵 생성 실패(무시):', err);
    }
  }

  async _initPostFx() {
    try {
      const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
        import('three/addons/postprocessing/EffectComposer.js'),
        import('three/addons/postprocessing/RenderPass.js'),
        import('three/addons/postprocessing/UnrealBloomPass.js'),
        import('three/addons/postprocessing/OutputPass.js')
      ]);
      const composer = new EffectComposer(this.renderer);
      const renderPass = new RenderPass(this.scene, this.camera);
      composer.addPass(renderPass);
      const size = this.renderer.getSize(new THREE.Vector2());
      const bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x || 1024, size.y || 768), 0.52, 0.55, 0.8);
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());
      this.composer = composer;
      this.bloomPass = bloomPass;
      this._postReady = true;
      this._syncComposer();
    } catch (err) {
      console.warn('[Renderer] 후처리(EffectComposer/Bloom) 로드 실패 — 기본 렌더로 폴백:', err && err.message ? err.message : err);
      this.composer = null;
      this.bloomPass = null;
      this._postReady = false;
    }
  }

  _syncComposer() {
    if (!this.composer) return;
    const dpr = Math.min(window.devicePixelRatio || 1, this._quality.pixelRatioCap) * this._resolutionScale;
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(this.width, this.height);
    if (this.bloomPass) {
      const q = this._quality;
      const moodBoost = (this.moodTarget && this.moodTarget.bloomBoost) || 1.0;
      this.bloomPass.strength = q.bloom ? q.bloomStrength * moodBoost : 0;
      this.bloomPass.radius = q.bloomRadius;
      this.bloomPass.threshold = q.bloomThreshold;
      this.bloomPass.enabled = !!q.bloom;
    }
  }

  _moodPreset(name) {
    const b = this.base;
    if (!b) return null;
    const mk = (o) => ({
      fogColor: new THREE.Color(o.fogColor), fogDensity: o.fogDensity,
      skyTop: new THREE.Color(o.skyTop), skyHorizon: new THREE.Color(o.skyHorizon),
      ground: new THREE.Color(o.ground), cloud: new THREE.Color(o.cloud),
      exposure: o.exposure, sunIntensity: o.sunIntensity, hemiIntensity: o.hemiIntensity,
      sunColor: new THREE.Color(o.sunColor), hemiSky: new THREE.Color(o.hemiSky), hemiGround: new THREE.Color(o.hemiGround),
      fillColor: new THREE.Color(o.fillColor), fillIntensity: o.fillIntensity,
      rimColor: new THREE.Color(o.rimColor), rimIntensity: o.rimIntensity,
      sunDir: new THREE.Vector3(o.sunDir.x, o.sunDir.y, o.sunDir.z).normalize(),
      envIntensity: o.envIntensity, sunDisc: o.sunDisc ?? 1.0, bloomBoost: o.bloomBoost ?? 1.0
    });
    if (name === 'void') {
      return mk({
        fogColor: 0x05021a, fogDensity: 0.0085, skyTop: 0x02010a, skyHorizon: 0x2a1466,
        ground: 0x08051c, cloud: 0x9f86ff, exposure: 1.18,
        sunIntensity: 1.2, hemiIntensity: 0.42,
        sunColor: 0xb9a4ff, hemiSky: 0x6a5cff, hemiGround: 0x0a0620,
        fillColor: 0x7a5cff, fillIntensity: 0.35, rimColor: 0xbfa4ff, rimIntensity: 0.5,
        sunDir: { x: 0, y: 0.55, z: -0.55 }, envIntensity: 0.4, sunDisc: 0.35, bloomBoost: 1.7
      });
    }
    if (name === 'shrine') {
      return mk({
        fogColor: 0x2a0508, fogDensity: 0.0068, skyTop: 0x120103, skyHorizon: 0x7a0d14,
        ground: 0x1b0305, cloud: 0xff5a4a, exposure: 0.98,
        sunIntensity: 1.5, hemiIntensity: 0.45,
        sunColor: 0xff6a4a, hemiSky: 0x8a1a1e, hemiGround: 0x1b0305,
        fillColor: 0xff3b30, fillIntensity: 0.3, rimColor: 0xff8a6a, rimIntensity: 0.55,
        sunDir: { x: 0.2, y: 0.32, z: -0.8 }, envIntensity: 0.5, sunDisc: 0.6, bloomBoost: 1.6
      });
    }
    const p = LIGHTING_PRESETS[this.lightingName] || LIGHTING_PRESETS.dusk;
    const out = mk({
      fogColor: p.fogColor, fogDensity: p.fogDensity * ((this._quality ? this._quality.fogDensity : 0.0028) / 0.0028),
      skyTop: p.skyTop, skyHorizon: p.skyHorizon, ground: p.ground, cloud: p.cloud,
      exposure: p.exposure, sunIntensity: p.sunIntensity, hemiIntensity: p.hemiIntensity,
      sunColor: p.sunColor, hemiSky: p.hemiSky, hemiGround: p.hemiGround,
      fillColor: p.fillColor, fillIntensity: p.fillIntensity,
      rimColor: p.rimColor, rimIntensity: p.rimIntensity,
      sunDir: p.sunDir, envIntensity: p.envIntensity, sunDisc: p.sunDisc, bloomBoost: p.bloomBoost
    });
    return out;
  }

  /** v3 — 시네마틱 조명 프리셋 전환: 'dusk'(황혼·기본) | 'night' | 'day' */
  setLighting(name) {
    if (!LIGHTING_PRESETS[name]) name = 'dusk';
    this.lightingName = name;
    if (!this._moodName) {
      this.moodTarget = this._moodPreset(null);
      this._syncComposer();
    }
    if (this.onLightingChange) this.onLightingChange(name, LIGHTING_PRESETS[name]);
  }

  get lighting() { return this.lightingName; }

  /** 'void' | 'shrine' | null */
  setMood(name) {
    const mood = name || null;
    if (mood === this._moodName) return;
    this._moodName = mood;
    this.moodTarget = this._moodPreset(mood);
    this._syncComposer();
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
    if (!this._moodName) {
      this.moodTarget = this._moodPreset(null);
    }
    this._syncComposer();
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
    if (this.composer) {
      const dpr = Math.min(window.devicePixelRatio || 1, this._quality.pixelRatioCap) * this._resolutionScale;
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(w, h);
    }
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
      lerpHexColor(c.sunColor, c.sunColor, t.sunColor, k);
      lerpHexColor(c.hemiSky, c.hemiSky, t.hemiSky, k);
      lerpHexColor(c.hemiGround, c.hemiGround, t.hemiGround, k);
      lerpHexColor(c.fillColor, c.fillColor, t.fillColor, k);
      lerpHexColor(c.rimColor, c.rimColor, t.rimColor, k);
      c.sunDir.lerp(t.sunDir, k).normalize();
      c.fogDensity += (t.fogDensity - c.fogDensity) * k;
      c.exposure += (t.exposure - c.exposure) * k;
      c.sunIntensity += (t.sunIntensity - c.sunIntensity) * k;
      c.hemiIntensity += (t.hemiIntensity - c.hemiIntensity) * k;
      c.fillIntensity += (t.fillIntensity - c.fillIntensity) * k;
      c.rimIntensity += (t.rimIntensity - c.rimIntensity) * k;
      c.envIntensity += (t.envIntensity - c.envIntensity) * k;
      c.sunDisc += (t.sunDisc - c.sunDisc) * k;
      c.bloomBoost += (t.bloomBoost - c.bloomBoost) * k;

      this.sunDir.copy(c.sunDir);
      this.scene.fog.color.copy(c.fogColor);
      this.scene.fog.density = c.fogDensity;
      this.renderer.toneMappingExposure = c.exposure;
      this.sun.intensity = c.sunIntensity;
      this.sun.color.copy(c.sunColor);
      this.hemi.intensity = c.hemiIntensity;
      this.hemi.color.copy(c.hemiSky);
      this.hemi.groundColor.copy(c.hemiGround);
      this.fill.color.copy(c.fillColor);
      this.fill.intensity = c.fillIntensity;
      this.rim.color.copy(c.rimColor);
      this.rim.intensity = c.rimIntensity;
      if ('environmentIntensity' in this.scene) this.scene.environmentIntensity = c.envIntensity;
      this.skyUniforms.uSunDir.value.copy(c.sunDir);
      this.skyUniforms.uSunIntensity.value = c.sunDisc;
      this.skyUniforms.uTop.value.copy(c.skyTop);
      this.skyUniforms.uHorizon.value.copy(c.skyHorizon);
      this.skyUniforms.uGround.value.copy(c.ground);
      this.skyUniforms.uCloudColor.value.copy(c.cloud);
      this.renderer.setClearColor(c.fogColor, 1);
      if (this.bloomPass) {
        const q = this._quality;
        this.bloomPass.strength = q.bloom ? q.bloomStrength * c.bloomBoost : 0;
      }
    }
  }

  render() {
    // 후처리 준비 완료 + 프리셋이 블룸 허용(Medium/High)일 때만 컴포저 사용, 그 외/실패 시 직접 렌더
    if (this._postReady && this.composer && this._quality.bloom) {
      this.composer.render();
      return;
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    try {
      if (this.envRT) this.envRT.dispose();
      if (this.composer && this.composer.dispose) this.composer.dispose();
      this.renderer.dispose();
    } catch (e) { /* noop */ }
  }
}
