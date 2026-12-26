/*
 * JUJUTSU: AWAKENING — 메인 통합 (부팅 · UI · 게임 루프)
 * ==============================================================================
 * 부팅 → 시작 화면 → 수술사 선택 → 자유 플레이(최소 HUD) → 캐릭터/주령/설정 메뉴
 * · 게임 루프: requestAnimationFrame + 델타타임 클램프(0.05s)
 * · 프레임 드롭 방지: FPS 모니터 → 해상도 스케일 자동 하향 → 필요 시 화질 한 단계 자동 하향
 */
import * as THREE from './vendor/three.js';
import { RendererEngine, LIGHTING_PRESETS } from './engine/renderer.js';
import { World } from './engine/world.js';
import { DestructionSystem } from './engine/destruction.js';
import { Player } from './engine/player.js';
import { HandTracker } from './engine/handTracking.js';
import { TechniqueSystem } from './engine/techniques.js';
import { BossManager, BOSS_TYPES, BOSS_ORDER } from './engine/boss.js';
import { AudioEngine } from './engine/audio.js';
import { CHARACTERS, getCharacter, GESTURE_LIBRARY, DEFAULT_SETTINGS } from './config/characters.js';

const $ = (id) => document.getElementById(id);
const SETTINGS_KEY = 'jujutsu-awakening-settings-v1';

/* ------------------------------------------------------------------ */
/*  상태                                                               */
/* ------------------------------------------------------------------ */
let settings = { ...DEFAULT_SETTINGS, characterId: 'gojo' };
const state = {
  screen: 'boot',      // 'boot' | 'start' | 'select' | 'play'
  characterId: 'gojo',
  modal: null,         // null | 'char' | 'boss' | 'settings'
  booted: false
};

let renderer = null;
let world = null;
let destruction = null;
let player = null;
let tracker = null;
let techniques = null;
let bosses = null;
let audio = null;

let lastTime = 0;
let fpsT = 0, fpsN = 0, lowStreak = 0, resScale = 1;
let toastTimer = 0;
let sixEyesTimer = 0;
let bossSpawnCount = 1; // 주령 소환 마릿수 (1 · 3 · 5 · 10)

/* ------------------------------------------------------------------ */
/*  설정 저장                                                          */
/* ------------------------------------------------------------------ */
function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const s = { ...DEFAULT_SETTINGS, characterId: 'gojo', ...parsed };
    s.sensitivity = Math.max(0.4, Math.min(2.2, Number(s.sensitivity) || 1));
    s.volume = Math.max(0, Math.min(1, Number(s.volume)));
    if (!['low', 'medium', 'high'].includes(s.quality)) s.quality = 'medium';
    if (!['dusk', 'night', 'day'].includes(s.lighting)) s.lighting = 'dusk';
    if (!getCharacter(s.characterId)) s.characterId = 'gojo';
    return s;
  } catch (e) {
    return { ...DEFAULT_SETTINGS, characterId: 'gojo' };
  }
}
function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (e) { /* 저장소를 못 쓰는 환경(사생활 보호 모드 등)은 무시 */ }
}

function cssHex(n) { return '#' + (n >>> 0).toString(16).padStart(6, '0'); }
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function nextFrame() { return new Promise((r) => requestAnimationFrame(() => r())); }

/* ------------------------------------------------------------------ */
/*  토스트 / 부팅 표시                                                  */
/* ------------------------------------------------------------------ */
function showToast(text, ms = 3000) {
  const t = $('gesture-toast');
  if (!t) return;
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

function setBoot(text, pct) {
  const st = $('boot-status');
  const fill = $('boot-fill');
  if (st) st.textContent = text;
  if (fill) fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
}

/* ------------------------------------------------------------------ */
/*  부팅                                                               */
/* ------------------------------------------------------------------ */
async function boot() {
  settings = loadSettings();
  state.characterId = settings.characterId;
  const canvas = $('game-canvas');
  $('boot-status').textContent = '게임 엔진을 준비하는 중...';

  try {
    setBoot('렌더러(Three.js)를 초기화하는 중...', 8);
    await nextFrame();
    renderer = new RendererEngine(canvas, settings);

    setBoot('현대 도시를 절차적으로 생성하는 중...', 28);
    await nextFrame();
    audio = new AudioEngine();
    audio.setEnabled(settings.sound);
    audio.setVolume(settings.volume);

    world = new World(renderer.scene, renderer);
    // v3 시네마틱 조명 프리셋(황혼/밤/주간) → 월드 머티리얼(창문 실내광·네온·젖은 노면·가로등 헤일로) 연동
    renderer.onLightingChange = (name, preset) => { if (world) world.applyLighting(preset); };
    world.applyLighting(LIGHTING_PRESETS[renderer.lighting] || LIGHTING_PRESETS.dusk);

    setBoot('플레이어 · 파괴 시스템을 연결하는 중...', 60);
    await nextFrame();
    player = new Player(renderer.camera, world, settings, canvas, renderer);
    destruction = new DestructionSystem(renderer.scene, world, audio, renderer, player);

    let bossesRef = null;
    techniques = new TechniqueSystem({
      scene: renderer.scene,
      camera: renderer.camera,
      player,
      world,
      destruction,
      audio,
      rendererEngine: renderer,
      hooks: {
        onTechnique: (tech) => showTechniqueFlash(tech),
        onDomain: (mood, kind) => handleDomainOverlay(mood, kind),
        getBosses: (pos, r) => (bossesRef ? bossesRef.getBossesInSphere(pos, r) : [])
      }
    });
    bosses = new BossManager({
      scene: renderer.scene, world, destruction, audio, player,
      techniquesRef: { get current() { return techniques; } }
    });
    bossesRef = bosses;

    // 모듈 간 콜백 연결
    destruction.onHitBosses = (center, radius, info) => bosses.applyHit(center, radius, info);
    world.onCellCollapsed = (cell) => destruction.cellCollapsedFx(cell);
    world.onCollapseRumble = (x, y, z, s) => { if (s > 0.35) audio.collapse(); };
    bosses.onChange = () => { if (state.modal === 'boss') renderModal(); };

    setBoot('손 인식 모듈 · UI를 준비하는 중...', 82);
    await nextFrame();

    // 캐릭터 초기 반영
    const char = getCharacter(state.characterId);
    player.setCharacter(char);
    techniques.characterId = char.id;

    // 손 인식(MediaPipe는 필요할 때만 불러옵니다)
    tracker = new HandTracker({
      video: $('cam-video'),
      previewCanvas: $('cam-canvas'),
      onGesture: (techId, opts) => castTechnique(techId, 'hand', opts),
      onCharge: (level) => { if (techniques) techniques.setFugaCharge(level); },
      onStatus: (status, message) => onTrackStatus(status, message),
      onPreviewText: (text) => { const l = $('cam-label'); if (l) l.textContent = text; }
    });
    tracker.setCharacter(char.id);

    // 플레이어 조이스틱 UI 훅
    player.onJoystick = (active, x, y, ox, oy) => {
      const j = $('joystick');
      const knob = $('joystick-knob');
      if (!j || !knob) return;
      if (!active) { j.classList.add('hidden'); return; }
      j.classList.remove('hidden');
      j.style.left = ox + 'px';
      j.style.top = oy + 'px';
      knob.style.transform = `translate(${x * 36}px, ${y * 36}px)`;
    };
    player.onFlyChange = (flying) => {
      $('btn-fly').classList.toggle('active', flying);
      $('btn-fly').textContent = flying ? '비행 ON' : '비행';
      $('fly-vert').classList.toggle('hidden', !flying);
      if (!flying) player.setVertical(0);
    };

    bindUI();
    fillCharacterCards();
    buildGesturePad();
    applySettings();

    setBoot('준비 완료', 100);
    state.booted = true;
    $('boot-start').classList.remove('hidden');

    // 서비스 워커(PWA 오프라인 캐시) 등록 — https/localhost 에서만
    registerServiceWorker();

    lastTime = performance.now();
    requestAnimationFrame(frame);
  } catch (err) {
    console.error('[Boot] 초기화 실패:', err);
    showFatal(err);
  }
}

function showFatal(err) {
  const st = $('boot-status');
  if (st) {
    st.textContent = '게임을 시작하지 못했습니다.\n' +
      (err && err.message ? '오류: ' + err.message : '') +
      '\n\nWebGL을 지원하는 최신 브라우저(iPad Safari 16 이상, Chrome, Edge)에서 HTTPS 주소로 열어 주세요.';
  }
  const fill = $('boot-fill');
  if (fill) fill.style.background = '#ff3b4e';
  $('boot-start').classList.add('hidden');
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const ok = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!ok) return;
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('[SW] 등록 실패(무시):', e));
}

/* ------------------------------------------------------------------ */
/*  화면 전환 / UI 바인딩                                               */
/* ------------------------------------------------------------------ */
function bindUI() {
  $('boot-start').addEventListener('click', () => {
    audio.unlock();
    audio.ui();
    showScreen('start');
  });
  $('btn-goto-select').addEventListener('click', () => {
    audio.unlock();
    audio.ui();
    showScreen('select');
  });
  $('btn-start-settings').addEventListener('click', () => openModal('settings'));
  $('btn-select-back').addEventListener('click', () => { audio.ui(); showScreen('start'); });

  // HUD 최소 버튼들
  $('btn-menu-char').addEventListener('click', () => openModal('char'));
  $('btn-menu-boss').addEventListener('click', () => openModal('boss'));
  $('btn-menu-settings').addEventListener('click', () => openModal('settings'));
  $('btn-camera').addEventListener('click', () => toggleTracking());

  $('btn-jump').addEventListener('pointerdown', (e) => { e.preventDefault(); if (player && player.enabled) player.requestJump(); });
  $('btn-fly').addEventListener('pointerdown', (e) => { e.preventDefault(); if (player && player.enabled) player.toggleFly(); });
  const domainEndBtn = $('btn-domain-end');
  if (domainEndBtn) {
    domainEndBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (techniques) techniques.endDomain();
      if (audio) audio.ui();
    });
  }
  const up = $('btn-up');
  const down = $('btn-down');
  const bindVert = (btn, v) => {
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); player.setVertical(v); btn.classList.add('active'); });
    const end = () => { player.setVertical(0); btn.classList.remove('active'); };
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
    btn.addEventListener('pointerleave', end);
  };
  bindVert(up, 1);
  bindVert(down, -1);

  // 모달 이벤트 위임
  const card = $('modal-card');
  card.addEventListener('click', onModalClick);
  card.addEventListener('input', onModalInput);
  $('modal-root').addEventListener('pointerdown', (e) => {
    if (e.target === $('modal-root')) closeModal();
  });

  // 키보드: 메뉴 닫기 / 숫자키 기술 발동
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && state.modal) { closeModal(); return; }
    if (state.screen !== 'play' || state.modal) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.code.startsWith('Digit')) {
      const n = parseInt(e.code.slice(5), 10);
      const c = getCharacter(state.characterId);
      if (n >= 1 && n <= c.techniques.length) {
        const t = c.techniques[n - 1];
        castTechnique(t.id, 'key', slashOptsFor(t.id));
      }
    }
  });

  // 화면 크기 / 회전
  window.addEventListener('resize', () => { if (renderer) renderer.resize(); });
  window.addEventListener('orientationchange', () => {
    setTimeout(() => { if (renderer) renderer.resize(); }, 260);
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => { if (renderer) renderer.resize(); });
  }

  // iOS 제스처/길게 누르기 방지
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });

  // 백그라운드 복귀 시 델타타임 튐 방지
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) lastTime = performance.now();
  });
}

function showScreen(name) {
  state.screen = name;
  $('screen-boot').classList.toggle('hidden', name !== 'boot');
  $('screen-start').classList.toggle('hidden', name !== 'start');
  $('screen-select').classList.toggle('hidden', name !== 'select');
  $('hud').classList.toggle('hidden', name !== 'play');
  if (name !== 'play') { const de = $('btn-domain-end'); if (de) de.classList.add('hidden'); }
  if (player) player.setControlEnabled(false);
  if (name === 'select') fillCharacterCards();
}

/* ------------------------- 캐릭터 선택 화면 ------------------------- */
function fillCharacterCards() {
  const wrap = $('character-cards');
  if (!wrap) return;
  wrap.innerHTML = CHARACTERS.map((c) => {
    const techHtml = c.techniques.map((t) => {
      const g = GESTURE_LIBRARY[t.gestureId];
      const banner = t.castBanner ? `“${esc(t.castBanner)}” · ` : '';
      return `<li><b>${esc(t.kanji)} ${esc(t.name)}</b><span>${banner}${esc(g ? g.label : '')}</span></li>`;
    }).join('');
    return `<article class="char-card ${state.characterId === c.id ? 'selected' : ''}" style="--c:${c.cssColor}; --c2:${c.cssColor2}">
      <div class="char-kanji">${esc(c.kanji)}</div>
      <h3>${esc(c.name)}<small>${esc(c.nameEn)}</small></h3>
      <p class="char-title">${esc(c.title)} · ${esc(c.theme)}</p>
      <p class="char-desc">${esc(c.description)}</p>
      <ul class="tech-list">${techHtml}</ul>
      <button class="btn btn-primary card-btn ui-block" data-select-char="${c.id}">${esc(c.name)}로 시작</button>
    </article>`;
  }).join('');
  wrap.querySelectorAll('[data-select-char]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (audio) { audio.unlock(); audio.ui(); }
      selectCharacter(btn.dataset.selectChar, true);
    });
  });
}

function selectCharacter(id, enterPlayNow = true) {
  const char = getCharacter(id);
  state.characterId = id;
  settings.characterId = id;
  saveSettings();
  if (player) player.setCharacter(char);
  if (techniques) techniques.setCharacter(char);
  if (tracker) tracker.setCharacter(id);
  buildGesturePad();
  if (state.screen === 'select') fillCharacterCards();
  if (enterPlayNow) enterPlay();
}

function enterPlay() {
  $('screen-boot').classList.add('hidden');
  $('screen-start').classList.add('hidden');
  $('screen-select').classList.add('hidden');
  $('hud').classList.remove('hidden');
  state.screen = 'play';

  if (audio) {
    audio.unlock();
    audio.setEnabled(settings.sound);
    audio.setVolume(settings.volume);
  }
  const spawn = world.getSpawn();
  player.teleport(spawn.x, spawn.z, spawn.yaw, spawn.y);
  player.setControlEnabled(true);
  applyPadVisibility();
  updateCameraButton();

  const c = getCharacter(state.characterId);
  showToast(`드래그: 둘러보기 · 왼쪽 조이스틱: 이동 · 하단 수인 버튼 또는 카메라 손동작으로 기술 발동 (${c.name})`, 5200);

  if (settings.handTracking && tracker && !tracker.running && tracker.status !== 'loading') {
    tracker.start();
  }
  lastTime = performance.now();
}

/* ------------------------- 수인 버튼 패드 ------------------------- */
function buildGesturePad() {
  const pad = $('gesture-pad');
  if (!pad) return;
  const c = getCharacter(state.characterId);
  pad.innerHTML = '';
  c.techniques.forEach((t, i) => {
    const g = GESTURE_LIBRARY[t.gestureId];
    const b = document.createElement('button');
    b.className = 'gesture-btn ui-block';
    b.type = 'button';
    b.dataset.tech = t.id;
    b.style.setProperty('--tc', cssHex(t.color));
    b.title = `${g ? g.label : ''} (PC 단축키 ${i + 1})`;
    b.setAttribute('aria-label', `${t.name} — ${g ? g.label : ''}`);
    b.innerHTML = `<span class="gb-kanji">${esc(t.glyph || t.kanji)}</span><span class="gb-name">${esc(t.dockLabel || t.name)}</span><span class="gb-hint">${esc(g ? g.short : '')}</span>`;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.classList.add('pressed');
      castTechnique(t.id, 'pad', slashOptsFor(t.id));
    });
    const rel = () => b.classList.remove('pressed');
    b.addEventListener('pointerup', rel);
    b.addEventListener('pointercancel', rel);
    b.addEventListener('pointerleave', rel);
    pad.appendChild(b);
  });
}

function applyPadVisibility() {
  const pad = $('gesture-pad');
  if (pad) pad.classList.toggle('hidden', !settings.gesturePad);
}

/* ------------------------- 기술 발동 / 연출 ------------------------- */
/** 스와이프 방향이 없는 입력(수인 패드·숫자키)용 참격 각도: 가로/세로/대각선 무작위 */
const SLASH_ANGLES = [0, Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, 3 * Math.PI / 4, -3 * Math.PI / 4];
function slashOptsFor(techId) {
  if (techId !== 'dismantle') return undefined;
  const angle = SLASH_ANGLES[Math.floor(Math.random() * SLASH_ANGLES.length)];
  return { angle };
}

function castTechnique(techId, source = 'ui', opts = undefined) {
  if (state.screen !== 'play' || state.modal || !techniques) return;
  if (audio) audio.unlock();
  techniques.cast(techId, opts || {});
}

function showTechniqueFlash(tech) {
  const el = $('technique-flash');
  if (el) {
    // v3 원작 고증: castBanner(짧은 한글 연출 자막) — 발동 순간만 잠깐 뜨고 사라짐 (HUD 아님)
    const head = tech.castBanner ? esc(tech.castBanner) : `${esc(tech.kanji)} · ${esc(tech.name)}`;
    const sub = tech.castBanner
      ? `${esc(tech.kanji)} ${esc(tech.name)}${tech.bannerSub ? ' — ' + esc(tech.bannerSub) : ''}`
      : `${esc(tech.kanji)} · ${esc(tech.nameEn)}`;
    el.innerHTML = `<small>${sub}</small>${head}`;
    el.style.setProperty('--flash', cssHex(tech.color));
    el.classList.remove('show');
    // 리플로우를 강제해 CSS 애니메이션을 다시 시작
    void el.offsetWidth;
    el.classList.add('show');
  }
  // 고죠 육안(六眼) 플래시 — 데이터 필드 sixEyesFlash: true 인 기술만
  if (tech.sixEyesFlash) triggerSixEyesFlash(tech);
}

function triggerSixEyesFlash(tech) {
  const el = $('six-eyes-flash');
  if (!el) return;
  el.style.setProperty('--eye', cssHex(tech.color2 || tech.color));
  el.style.setProperty('--eye-main', cssHex(tech.color));
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(sixEyesTimer);
  sixEyesTimer = setTimeout(() => el.classList.remove('show'), 640);
}

function handleDomainOverlay(mood, kind) {
  const ov = $('fx-overlay');
  const endBtn = $('btn-domain-end');
  if (endBtn) {
    // v4 — 영역전개(무량공처·복마어주자)가 열려 있는 동안만 領域 해제 버튼 표시
    const active = mood === 'void' || mood === 'shrine';
    endBtn.classList.toggle('hidden', !active);
  }
  if (!ov) return;
  if (mood === 'void') {
    ov.className = 'void';
    ov.style.opacity = '0.86';
  } else if (mood === 'shrine') {
    ov.className = 'shrine';
    ov.style.opacity = '1';
  } else if (mood === 'casting') {
    // 예열: 살짝 반전이 스며들기 시작
    ov.className = kind === 'void' ? 'void' : 'shrine';
    ov.style.opacity = '0.18';
  } else {
    ov.className = '';
    ov.style.opacity = '0';
  }
}

/* ------------------------- 손 인식 (카메라) ------------------------- */
async function toggleTracking() {
  if (!tracker) return;
  if (tracker.running || tracker.status === 'loading') {
    tracker.stop();
    settings.handTracking = false;
    saveSettings();
    updateCameraButton();
    $('cam-preview').classList.add('hidden');
    showToast('카메라 손 인식을 껐습니다. 하단 수인 버튼으로 계속 플레이할 수 있습니다.', 2600);
  } else {
    settings.handTracking = true;
    saveSettings();
    updateCameraButton();
    await tracker.start();
  }
}

function updateCameraButton() {
  const btn = $('btn-camera');
  if (!btn || !tracker) return;
  const loading = tracker.status === 'loading';
  const on = tracker.running || loading;
  btn.textContent = loading ? '카메라 …' : (on ? '카메라 ON' : '카메라');
  btn.classList.toggle('active', !!on);
}

function onTrackStatus(status, message) {
  updateCameraButton();
  if (status === 'active') {
    $('cam-preview').classList.remove('hidden');
    showToast(message || '손 인식을 켰습니다. 양손을 카메라에 보여주세요.', 3400);
  } else if (status === 'loading') {
    showToast(message || '카메라를 준비하는 중...', 2600);
  } else if (status === 'denied' || status === 'unsupported' || status === 'error') {
    $('cam-preview').classList.add('hidden');
    settings.handTracking = false;
    saveSettings();
    updateCameraButton();
    showToast((message || '손 인식을 사용할 수 없습니다.') + '\n👉 하단 수인 버튼 패드로 모든 기술을 제한 없이 사용할 수 있습니다.', 7000);
  } else if (status === 'off') {
    $('cam-preview').classList.add('hidden');
  }
}

/* ------------------------- 설정 적용 ------------------------- */
function applySettings() {
  if (renderer) {
    renderer.applyQuality(settings.quality, settings.shadows);
    renderer.setLighting(settings.lighting || 'dusk');
  }
  if (audio) {
    audio.setEnabled(settings.sound);
    audio.setVolume(settings.volume);
  }
  applyPadVisibility();
  saveSettings();
}

function resetCity() {
  if (!world) return;
  if (techniques) techniques.reset();
  if (bosses) bosses.reset();
  if (destruction) destruction.reset();
  const spawn = world.reset();
  if (player) player.teleport(spawn.x, spawn.z, spawn.yaw, spawn.y);
  if (renderer) {
    renderer.applyQuality(settings.quality, settings.shadows);
    renderer.setLighting(settings.lighting || 'dusk');
  }
  showToast('도시가 초기 상태로 재생성되었습니다.', 2400);
  if (audio) audio.ui();
}

/* ------------------------------------------------------------------ */
/*  모달 (캐릭터 변경 · 주령 소환 · 설정)                                */
/* ------------------------------------------------------------------ */
function openModal(type) {
  if (!state.booted) return;
  state.modal = type;
  $('modal-root').classList.remove('hidden');
  if (player) player.setControlEnabled(false);
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  if (audio) audio.ui();
  renderModal();
}

function closeModal() {
  state.modal = null;
  $('modal-root').classList.add('hidden');
  if (state.screen === 'play' && player) player.setControlEnabled(true);
  lastTime = performance.now();
}

function closeModalAfterPlayAction() {
  state.modal = null;
  $('modal-root').classList.add('hidden');
  if (state.screen === 'play' && player) player.setControlEnabled(true);
}

function renderModal() {
  const card = $('modal-card');
  if (!card) return;
  if (state.modal === 'char') card.innerHTML = charMenuHtml();
  else if (state.modal === 'boss') {
    card.innerHTML = bossMenuHtml();
    // v3: index.html 의 <template id="boss-count-tpl"> 를 소환 메뉴에 끼워 마릿수 선택 버튼(1·3·5·10) 표시
    const tpl = $('boss-count-tpl');
    const slot = $('boss-count-slot');
    if (tpl && slot) {
      slot.appendChild(tpl.content.cloneNode(true));
      slot.querySelectorAll('[data-boss-count]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.bossCount) === bossSpawnCount);
      });
    }
  }
  else if (state.modal === 'settings') card.innerHTML = settingsHtml();
}

function charMenuHtml() {
  const cur = getCharacter(state.characterId);
  return `<div class="modal-head"><h3>캐릭터 변경</h3><button class="modal-close" data-action="close" aria-label="닫기">✕</button></div>
    <p class="m-note">현재 수술사: <b style="color:${cur.cssColor}">${esc(cur.name)}</b> — 변경하면 손 모델·수인·기술이 즉시 바뀝니다.</p>
    <div class="m-col" style="margin-top:10px">
      ${CHARACTERS.map((ch) => {
        const used = ch.id === state.characterId;
        return `<div class="boss-card" style="--bc:${ch.cssColor}">
          <div class="b-top">
            <div><div class="b-name">${esc(ch.name)} <span class="b-tag">${esc(ch.title)}</span></div></div>
            <button class="btn btn-small ${used ? 'btn-ghost' : 'btn-primary'}" data-action="char-select" data-char="${ch.id}" ${used ? 'disabled' : ''}>${used ? '사용 중' : '변경'}</button>
          </div>
          <div class="b-desc">${esc(ch.description)}</div>
          <div class="b-desc">수인: ${ch.techniques.map((t) => `${esc(t.kanji)} ${esc(t.name)} (${esc(GESTURE_LIBRARY[t.gestureId].short)})`).join(' · ')}</div>
        </div>`;
      }).join('')}
    </div>
    <div style="display:flex;gap:10px;margin-top:14px"><button class="btn btn-small btn-ghost" data-action="close" style="flex:1">닫기</button></div>`;
}

function bossMenuHtml() {
  const list = BOSS_ORDER.map((id) => {
    const t = BOSS_TYPES[id];
    return `<div class="boss-card" style="--bc:${t.css}">
      <div class="b-top">
        <div><div class="b-name">${esc(t.name)}</div><div class="b-tag">${esc(t.tag)}</div></div>
        <button class="btn btn-small btn-primary" data-action="boss-spawn" data-boss="${id}">소환</button>
      </div>
      <div class="b-desc">${esc(t.description)}</div>
    </div>`;
  }).join('');
  const summoned = bosses ? bosses.bosses.map((b) => `<div class="summoned-item">
      <span><b style="color:${b.type.css}">${esc(b.type.name)}</b> <span class="b-tag">· ${Math.round(Math.hypot(b.group.position.x - player.pos.x, b.group.position.z - player.pos.z))}m</span></span>
      <button class="btn btn-small btn-danger" data-action="boss-remove" data-id="${b.id}">제거</button>
    </div>`).join('') : '';

  return `<div class="modal-head"><h3>주령 소환</h3><button class="modal-close" data-action="close" aria-label="닫기">✕</button></div>
    <p class="m-note">바라보는 지점의 지면에 원형·부채꼴 대형으로 간격을 벌려 소환됩니다. 체력바·승패·점수는 없으며, 충분히 맞으면 산산조각 폭발과 함께 완전히 사라집니다.</p>
    <div id="boss-count-slot"></div>
    <div class="m-col" style="margin-top:10px">${list}</div>
    <div class="m-section-title">소환된 주령 (${bosses ? bosses.bosses.length : 0})</div>
    ${summoned || '<p class="m-note">아직 소환된 주령이 없습니다.</p>'}
    <div style="display:flex;gap:10px;margin-top:14px">
      <button class="btn btn-small btn-danger" data-action="boss-remove-all" style="flex:1" ${bosses && bosses.bosses.length ? '' : 'disabled'}>전체 제거</button>
      <button class="btn btn-small btn-ghost" data-action="close" style="flex:1">닫기</button>
    </div>`;
}

function settingsHtml() {
  const q = settings.quality;
  const seg = (v, label) => `<button class="${q === v ? 'active' : ''}" data-action="quality" data-q="${v}">${label}</button>`;
  const lseg = (v, label) => `<button class="${settings.lighting === v ? 'active' : ''}" data-action="lighting" data-l="${v}">${label}</button>`;
  const handOn = tracker && (tracker.running || tracker.status === 'loading');
  return `<div class="modal-head"><h3>설정</h3><button class="modal-close" data-action="close" aria-label="닫기">✕</button></div>
    <div class="m-row">
      <div><div class="m-label">화질</div><div class="m-sub">iPad 발열·프레임에 맞춰 조절 (Low / Medium / High)</div></div>
      <div class="seg">${seg('low', 'Low')}${seg('medium', 'Medium')}${seg('high', 'High')}</div>
    </div>
    <div class="m-row">
      <div><div class="m-label">조명 · 시간대</div><div class="m-sub">시네마틱 조명 프리셋 (기본: 황혼 — 시부야 블루아워)</div></div>
      <div class="seg">${lseg('dusk', '황혼')}${lseg('night', '밤')}${lseg('day', '주간')}</div>
    </div>
    <div class="m-row">
      <div><div class="m-label">그림자</div><div class="m-sub">방향성 실시간 그림자 (해상도는 화질에 연동)</div></div>
      <button class="toggle ${settings.shadows ? 'on' : ''}" data-action="toggle-shadows" aria-label="그림자"></button>
    </div>
    <div class="m-row">
      <div><div class="m-label">시야 감도</div><div class="m-sub">드래그 · 마우스 회전 민감도</div></div>
      <div style="display:flex;align-items:center;gap:8px">
        <input id="range-sens" type="range" min="0.4" max="2.2" step="0.05" value="${settings.sensitivity}">
        <span id="val-sens" style="width:34px;text-align:right;font-size:12px;color:#9ab">${Number(settings.sensitivity).toFixed(2)}</span>
      </div>
    </div>
    <div class="m-row">
      <div><div class="m-label">손 인식 (전면 카메라)</div><div class="m-sub">MediaPipe HandLandmarker로 양손 21관절 추적 · 켜면 카메라 권한을 요청합니다</div></div>
      <button class="toggle ${handOn ? 'on' : ''}" data-action="toggle-hand" aria-label="손 인식"></button>
    </div>
    <div class="m-row">
      <div><div class="m-label">사운드</div><div class="m-sub">Web Audio 절차적 효과음</div></div>
      <button class="toggle ${settings.sound ? 'on' : ''}" data-action="toggle-sound" aria-label="사운드"></button>
    </div>
    <div class="m-row">
      <div><div class="m-label">볼륨</div></div>
      <input id="range-vol" type="range" min="0" max="1" step="0.05" value="${settings.volume}">
    </div>
    <div class="m-row">
      <div><div class="m-label">수인 버튼 패드</div><div class="m-sub">화면 하단 기술 버튼 표시 (카메라 없이도 모든 기술 체험)</div></div>
      <button class="toggle ${settings.gesturePad ? 'on' : ''}" data-action="toggle-pad" aria-label="수인 패드"></button>
    </div>
    <div class="m-row">
      <div><div class="m-label">도시 리셋</div><div class="m-sub">무너진 건물·파편·주령을 모두 초기 상태로</div></div>
      <button class="btn btn-small btn-danger" data-action="city-reset">도시 리셋</button>
    </div>
    <p class="m-note">조작: <span class="kbd">드래그</span> 시야 · <span class="kbd">왼쪽 화면</span> 조이스틱 · <span class="kbd">WASD</span> 이동 · <span class="kbd">Space</span> 점프 · <span class="kbd">F</span> 비행 · <span class="kbd">1</span>–<span class="kbd">5</span> 기술 · <span class="kbd">Esc</span> 메뉴 닫기</p>`;
}

function onModalClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const a = el.dataset.action;
  if (audio) audio.ui();

  switch (a) {
    case 'close':
      closeModal();
      break;
    case 'char-select': {
      const id = el.dataset.char;
      closeModalAfterPlayAction();
      selectCharacter(id, false);
      showToast(`${getCharacter(id).name}(으)로 변경했습니다.`, 2200);
      break;
    }
    case 'boss-spawn': {
      const typeId = el.dataset.boss;
      const o = new THREE.Vector3();
      const d = new THREE.Vector3();
      player.getAim(o, d);
      const origin = o.clone();
      const dir = d.clone();
      const count = bossSpawnCount;
      closeModalAfterPlayAction();
      bosses.spawn(typeId, origin, dir, count);
      if (count > 1) showToast(`${BOSS_TYPES[typeId].name} ${count}마리를 원형 대형으로 소환했습니다.`, 2200);
      break;
    }
    case 'boss-count': {
      bossSpawnCount = Math.max(1, Math.min(10, Number(el.dataset.bossCount) || 1));
      renderModal();
      break;
    }
    case 'lighting': {
      settings.lighting = el.dataset.l || 'dusk';
      applySettings();
      renderModal();
      break;
    }
    case 'boss-remove': {
      const id = Number(el.dataset.id);
      const b = bosses.bosses.find((x) => x.id === id);
      if (b) bosses.removeBoss(b);
      renderModal();
      break;
    }
    case 'boss-remove-all':
      bosses.removeAll();
      renderModal();
      break;
    case 'quality':
      settings.quality = el.dataset.q;
      resScale = 1;
      applySettings();
      renderModal();
      break;
    case 'toggle-shadows':
      settings.shadows = !settings.shadows;
      applySettings();
      renderModal();
      break;
    case 'toggle-sound':
      settings.sound = !settings.sound;
      applySettings();
      renderModal();
      break;
    case 'toggle-pad':
      settings.gesturePad = !settings.gesturePad;
      applySettings();
      renderModal();
      break;
    case 'toggle-hand':
      toggleTracking();
      renderModal();
      break;
    case 'city-reset':
      resetCity();
      renderModal();
      break;
    default:
      break;
  }
}

function onModalInput(e) {
  if (e.target.id === 'range-sens') {
    settings.sensitivity = parseFloat(e.target.value);
    const v = $('val-sens');
    if (v) v.textContent = settings.sensitivity.toFixed(2);
    saveSettings();
  } else if (e.target.id === 'range-vol') {
    settings.volume = parseFloat(e.target.value);
    if (audio) audio.setVolume(settings.volume);
    saveSettings();
  }
}

/* ------------------------------------------------------------------ */
/*  게임 루프                                                          */
/* ------------------------------------------------------------------ */
function frame(now) {
  requestAnimationFrame(frame);
  if (!renderer || !state.booted) return;

  let dt = (now - lastTime) / 1000;
  if (!isFinite(dt) || dt <= 0) dt = 0.016;
  lastTime = now;
  const rawDt = Math.min(dt, 0.25); // v4 — 실시간(real time) 기준: 슬로모션/히트스톱·렉에도 흐르는 시계
  dt = Math.min(dt, 0.05); // 델타타임 클램프 (탭 전환·렉 시 폭주 방지)

  const simulating = state.screen === 'play' && !state.modal;

  if (simulating) {
    player.update(dt, true);
    techniques.update(dt, rawDt);
    bosses.update(dt, player.pos);
    world.update(dt);
    destruction.update(dt);
  } else {
    // 메뉴/시작 화면: 플레이어 정지 상태 유지 (카메라·손 모델 자세만 갱신)
    player.update(dt, false);
  }

  renderer.updateShadowFocus(player.pos);
  renderer.update(dt);
  renderer.render();

  // ---- FPS 모니터 (플레이 중에만) ----
  if (simulating) {
    fpsT += dt; fpsN++;
    if (fpsT >= 1.2) {
      const fps = fpsN / fpsT;
      fpsT = 0; fpsN = 0;
      handleFps(fps);
    }
  } else {
    fpsT = 0; fpsN = 0;
  }
}

function handleFps(fps) {
  if (fps < 28) lowStreak++;
  else lowStreak = Math.max(0, lowStreak - 1);

  if (lowStreak >= 2) {
    lowStreak = 0;
    if (resScale > 0.64) {
      resScale = Math.max(0.64, resScale - 0.14);
      renderer.setResolutionScale(resScale);
    } else if (settings.quality !== 'low') {
      settings.quality = settings.quality === 'high' ? 'medium' : 'low';
      resScale = 1;
      saveSettings();
      renderer.applyQuality(settings.quality, settings.shadows);
      showToast(`부드러운 플레이를 위해 화질을 ${settings.quality.toUpperCase()}(으)로 자동 조정했습니다. 설정에서 언제든 바꿀 수 있습니다.`, 3600);
    }
  } else if (fps > 54 && resScale < 1) {
    resScale = Math.min(1, resScale + 0.06);
    renderer.setResolutionScale(resScale);
  }
}

/* ------------------------------------------------------------------ */
/*  디버그 / 검증용 훅 (개발자 도구 콘솔에서 사용)                        */
/* ------------------------------------------------------------------ */
function installDebugHook() {
  window.__JUJUTSU__ = {
    get state() { return state; },
    get settings() { return settings; },
    get world() { return world; },
    get player() { return player; },
    get techniques() { return techniques; },
    get destruction() { return destruction; },
    get bosses() { return bosses; },
    get tracker() { return tracker; },
    get renderer() { return renderer; },
    cast: (techId, opts) => castTechnique(techId, 'debug', opts || slashOptsFor(techId)),
    endDomain: () => (techniques ? techniques.endDomain() : false),
    castLog: () => (techniques ? techniques.castLog : []),
    spawnBoss: (typeId, count = 1) => {
      if (state.modal) closeModalAfterPlayAction();
      const o = new THREE.Vector3(); const d = new THREE.Vector3();
      player.getAim(o, d);
      return bosses.spawn(typeId, o.clone(), d.clone(), count);
    },
    setBossCount: (n) => { bossSpawnCount = Math.max(1, Math.min(10, Number(n) || 1)); },
    get bossSpawnCount() { return bossSpawnCount; },
    enterPlay: (charId) => {
      if (charId) { selectCharacter(charId, false); }
      enterPlay();
    },
    resetCity,
    showScreen
  };
}

/* ------------------------------------------------------------------ */
/*  시작                                                               */
/* ------------------------------------------------------------------ */
window.addEventListener('load', () => {
  installDebugHook();
  boot();
});
