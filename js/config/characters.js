/*
 * JUJUTSU: AWAKENING — 캐릭터·기술 데이터 (데이터 주도 설계) · v4.1.0
 * ============================================================
 * 새로운 캐릭터를 추가하고 싶다면 이 파일의 CHARACTERS 배열에 객체 하나만 추가하면 됩니다.
 *  - id            : 내부 식별자 (영문 소문자)
 *  - techniques[]  : 기술 목록. 각 기술은 손동작(gesture) / 3D 이펙트(effect) /
 *                    파괴 방식(destruction) / 카메라 연출(camera) / 사운드(sound)를 가집니다.
 *  - arm           : 1인칭 3D 손 모델의 소매·피부·포인트 색상
 *
 * ※ 체력·경험치·레벨·점수·쿨타임은 이 게임에 존재하지 않습니다. 모든 기술은 제한 없이 중첩 연속 사용합니다.
 * ※ v2.0.0: 공격기의 고정 사거리(distance/maxDist/range)를 모두 제거했습니다.
 *           모든 공격은 건물·도로·프롭·주령에 실제로 부딪힐 때까지 날아가며, 부딪힌 지점이 곧 사거리입니다.
 * ※ v3.0.0 (원작 고증 데이터 주도 필드):
 *    - castBanner   : 발동 순간만 잠깐 뜨는 짧은 한글 연출 자막 (HUD 아님 · 1.6초 뒤 사라짐)
 *    - bannerSub    : 자막 아래 작은 원작 표기 (선택)
 *    - sixEyesFlash : true → 시전 순간 육안(蒼い 눈동자 빛번짐) 플래시 + 주력 오라 (고죠 전용)
 *    - slashPalette : 해(解) 참격 색 조합 [백, 흑, 적] (스쿠나 전용)
 *    - furnaceFlame : 개(開) 차지 중 검은 화로 불꽃 (스쿠나 전용)
 * ※ v4.1.0 (실영상 수인 보정):
 *    - 고죠 실영상 4종(IMG_3680~3683): 혁=검지 세워 정면 전진 찌름 · 창=편 손바닥→주먹 쥐기 ·
 *      허식 자=양손 벌림→모음→정면 발사(2단계) · 무량공처=검지·중지 교차 0.35초 유지
 *    - 스쿠나 공간참(空)=검지+중지 브이(V) 만들고 긋기 (붙인 2지 스와이프는 미달)
 *    - 복마어주자 ↔ 개(開) 오발 차단
 * ※ v4.0.0 (통합 업그레이드):
 *    - range: Infinity — 모든 공격 기술은 처음 닿는 지점(주령·건물·기둥·지면)에서 절단/폭발하고 종료.
 *      (1000m 밖 우주로 이탈할 때만 조용히 회수)
 *    - 모든 공격은 화면 정중앙 조준점(camera.getWorldDirection) 방향으로만 발사됩니다.
 *      손 스와이프 방향(dirX/dirY/angle)은 참격의 시각적 칼날 기울기(roll)에만 쓰입니다.
 *    - dockLabel : 하단 터치 도크 버튼 표기 (예: '개 開' · '공간참 空' · '복마어주자 領')
 *    - 스쿠나 공간참(空) 정식 추가 · 스쿠나 5대 수인(해·팔·공간참·개·복마어주자)
 *    - 영역전개(무량공처·복마어주자)는 12.0초 뒤 자동 종료 (techniques.js DOMAIN_DURATION)
 */

export const GESTURE_LIBRARY = {
  both_open_front:  { id: 'both_open_front',  sides: 2, label: '양손 모두 5손가락을 확실히 펴 손바닥을 정면으로 0.35초 유지', short: '양손 활짝 유지' },
  open_to_fist:     { id: 'open_to_fist',     sides: 1, label: '편 손바닥(4~5지 펼침) → 주먹으로 꽉 움켜쥐기 (0.45초 이내 전환)', short: '편 손바닥→주먹 쥐기' },
  point_thrust:     { id: 'point_thrust',     sides: 1, label: '검지 하나만 세운 채 카메라 정면으로 찌르듯 밀어내기 (손 크기 1.24배↑ / 0.45초 내)', short: '검지 세움→정면 찌름' },
  gather_purple:    { id: 'gather_purple',    sides: 2, label: '양손을 활짝 펴 좌우로 벌리기 → 중앙으로 모아 합치기(준비 3초) → 한 손을 카메라 정면으로 뻗어 발사 (보조: 딱밤 스냅)', short: '양손 벌림→모음→정면 발사' },
  crossed_fingers:  { id: 'crossed_fingers',  sides: 1, label: '검지와 중지를 교차(Crossed fingers)한 채 약지·소지·엄지 접고 입체 옆에 0.35초 유지', short: '검지·중지 교차 0.35초' },
  stroke:           { id: 'stroke',           sides: 1, label: '검지 1개만 확실히 편 채 0.14초 유지하거나 옆·대각선으로 빠르게 휘두르기 (연속 참격과 분리)', short: '검지 유지/휘두름' },
  fist_open:        { id: 'fist_open',        sides: 1, label: '주먹/접힘 → 4~5손가락을 0.45초 안에 활짝 펼치기 또는 손을 앞으로 전진 버스트', short: '주먹→손 펼침' },
  v_swipe:          { id: 'v_swipe',          sides: 1, label: '검지+중지로 뚜렷한 브이(V)를 만들고(끝 간격 ≥0.55) 그 자세로 옆·대각선·위아래로 긋기', short: '브이(V) 만들고 긋기' },
  bow_draw:         { id: 'bow_draw',         sides: 2, label: '양손 활당기기 — 한 손은 주먹/느슨한 손으로 고정, 다른 손과의 거리를 0.08 이상 벌리거나 당기며 펼치기 (반드시 양손)', short: '양손 활 당기기' },
  a_frame:          { id: 'a_frame',          sides: 2, label: 'A-프레임 삼각형 텐트 — 양손 윗손끝(중지·약지)을 맞대고 손목은 넓게 벌린 채 0.35초 유지', short: 'A-프레임 인결' }
};

/* ------------------------------------------------------------------ */
/*  고죠 사토루 (Gojo Satoru)                                          */
/* ------------------------------------------------------------------ */
const GOJO = {
  id: 'gojo',
  name: '고죠 사토루',
  nameEn: 'Satoru Gojo',
  title: '최강의 주술사',
  kanji: '五条悟',
  color: 0x4cc9ff,
  color2: 0xc9f1ff,
  cssColor: '#4cc9ff',
  cssColor2: '#c9f1ff',
  theme: '육안(六眼) · 무하한 · 무량공처 — 푸른 공간 왜곡과 무한의 정보',
  description: '검은 고전 교복 소매와 여섯 눈(六眼). 공간을 흡인하는 창(蒼), 반발하는 혁(赫), 둘을 합친 허식 자(茈), 그리고 검은 우주가 열리는 영역전개 무량공처.',
  arm: {
    sleeve: 0x0d1424,
    sleeveEdge: 0x1c2a45,
    cuff: 0x4cc9ff,
    skin: 0xf3d3c1,
    skinShade: 0xe2b8a4,
    accent: 0x4cc9ff,
    nail: 0xdfe9f5,
    aura: 0x59c8ff
  },
  aura: { color: 0x4cc9ff, color2: 0x9ee7ff },
  techniques: [
    {
      id: 'infinity',
      name: '무하한',
      nameEn: 'Infinity',
      kanji: '無下限',
      dockLabel: '무하한',
      color: 0x6fd8ff,
      color2: 0xe8fbff,
      gestureId: 'both_open_front',
      pose: 'both_open_front',
      flashDuration: 1.5,
      castBanner: '무하한 · 無下限',
      bannerSub: 'Limitless',
      sixEyesFlash: true,
      description: '양손을 5손가락까지 활짝 펴 0.35초 유지하면 무한의 공간 장벽이 펼쳐진다. 주령의 공격과 파편이 닿기 직전 정지한 뒤 튕겨난다. (재발동으로 유지 시간 갱신)',
      effect: 'infinity',
      params: { radius: 2.6, duration: 8 },
      destruction: { mode: 'infinity', pushRadius: 9, force: 6 },
      camera: { shake: 0.08, fov: 3, duration: 0.5 },
      sound: { pattern: 'infinity', dur: 2.5 }
    },
    {
      id: 'blue',
      name: '창',
      nameEn: 'Blue',
      kanji: '蒼',
      dockLabel: '창',
      color: 0x2f8cff,
      color2: 0xbfe3ff,
      gestureId: 'open_to_fist',
      pose: 'open_to_fist',
      flashDuration: 1.8,
      castBanner: '술식순전 · 蒼',
      bannerSub: '蒼 · Lapse: Blue',
      sixEyesFlash: true,
      vortex: true,
      range: Infinity,
      description: '편 손바닥을 주먹으로 꽉 움켜쥐면(0.45초 이내) 공간을 움켜쥔다. 화면 정중앙 조준점 방향으로 파편과 공기가 한 점으로 빨려 들어와 압축 붕괴한다. (0.38초 쿨다운 · 사거리 무제한)',
      effect: 'blue',
      params: { castTime: 0.7, orbRadius: 2.4, radius: 13 },
      destruction: { mode: 'implode', radius: 13, force: 18, debris: 1.5, dust: 1.2 },
      camera: { shake: 0.6, fov: -6, duration: 0.8 },
      sound: { pattern: 'blue', dur: 1.1 }
    },
    {
      id: 'red',
      name: '혁',
      nameEn: 'Red',
      kanji: '赫',
      dockLabel: '혁',
      color: 0xff3b46,
      color2: 0xffc2b8,
      gestureId: 'point_thrust',
      pose: 'point_thrust',
      flashDuration: 1.6,
      castBanner: '술식반전 · 赫',
      bannerSub: '赫 · Reversal: Red',
      sixEyesFlash: true,
      whiteHotCore: true,
      range: Infinity,
      description: '검지 하나만 위로 세운 뒤 카메라 정면으로 찌르듯 손을 밀어내면(손 크기 1.24배↑ / 0.45초 내) 강한 반발력이 화면 정중앙 조준점 방향으로 폭발한다. 백열 붉은 코어와 고속 충격파 링이 닿는 지점의 모든 것을 방사형으로 날려 버린다. (0.38초 쿨다운 · 사거리 무제한)',
      effect: 'red',
      params: { castTime: 0.15, radius: 11 },
      destruction: { mode: 'blast', radius: 11, force: 34, debris: 2.2, dust: 1.5 },
      camera: { shake: 1.0, fov: 10, duration: 0.7 },
      sound: { pattern: 'red', dur: 1.0 }
    },
    {
      id: 'purple',
      name: '허식 자',
      nameEn: 'Hollow Purple',
      kanji: '茈',
      dockLabel: '허식 자',
      color: 0xb34bff,
      color2: 0xf0d4ff,
      gestureId: 'gather_purple',
      pose: 'flick',
      flashDuration: 2.2,
      castBanner: '허식 · 茈',
      bannerSub: '茈 · Hollow Purple',
      sixEyesFlash: true,
      dualityFusion: true,
      range: Infinity,
      description: '양손을 활짝 펴 좌우로 벌린 뒤 중앙으로 모아 합치면 「허식 자 준비 — 정면 발사!」(3초) — 이어서 한 손을 카메라 정면으로 뻗거나 합친 채 0.25초 정면을 유지하면 푸른 창과 붉은 혁이 융합된 보라빛 구체가 화면 정중앙 방향으로 발사된다. 직선상의 모든 것을 소멸시킨다. (보조 수인: 엄지·중지 핀치 → 딱밤 스냅 · 사거리 무제한)',
      effect: 'purple',
      params: { castTime: 0.95, speed: 62, orbRadius: 3.0, pathRadius: 6.5, endRadius: 17 },
      destruction: { mode: 'beam', radius: 6.5, force: 10, debris: 0.6, dust: 1.0, endRadius: 17 },
      camera: { shake: 1.4, fov: 14, duration: 1.4 },
      sound: { pattern: 'purple', dur: 2.4 }
    },
    {
      id: 'void',
      name: '무량공처',
      nameEn: 'Unlimited Void',
      kanji: '無量空處',
      dockLabel: '무량공처',
      color: 0x7a5cff,
      color2: 0xffffff,
      gestureId: 'crossed_fingers',
      pose: 'twist',
      flashDuration: 2.6,
      castBanner: '영역전개 · 無量空處',
      bannerSub: '無量空處 · Unlimited Void',
      sixEyesFlash: true,
      galaxyDome: true,
      domain: true,
      description: '검지와 중지를 교차(Crossed fingers)해 약지·소지·엄지를 접고 입체(얼굴·가슴) 옆에 세운 채 0.35초 유지하면 영역전개 — 빛줄기가 쏟아지는 검은 우주/백색 은하 정보 공간. 12초 뒤 자동으로 도시로 복귀하고, 다시 수인을 취하거나 領域 해제 버튼으로 조기 해제할 수 있다.',
      effect: 'void',
      params: { castTime: 1.2, radius: 46, duration: 12.0 },
      destruction: { mode: 'domain', radius: 46, force: 0, debris: 0, dust: 0.4 },
      camera: { shake: 0.5, fov: 12, duration: 1.2 },
      sound: { pattern: 'void', dur: 4.0 }
    }
  ]
};

/* ------------------------------------------------------------------ */
/*  료멘 스쿠나 (Ryomen Sukuna)                                        */
/* ------------------------------------------------------------------ */
const SUKUNA = {
  id: 'sukuna',
  name: '료멘 스쿠나',
  nameEn: 'Ryomen Sukuna',
  title: '주술의 왕',
  kanji: '両面宿儺',
  color: 0xff3b4e,
  color2: 0xffb3a6,
  cssColor: '#ff3b4e',
  cssColor2: '#ffb3a6',
  theme: '해 · 팔 · 공간참 · 개 — 보이지 않는 참격과 검은 화로의 불꽃',
  description: '검은 주술 문신과 기모노 소매. 검지로 긋는 해(解), 격자처럼 난도질하는 팔(捌), 검지·중지로 공간을 가르는 공간참(空), 검은 화로 불꽃에서 태어난 화살 개(開), 해골·봉·등롱의 붉은 신사 복마어주자.',
  arm: {
    sleeve: 0xe9e2d6,
    sleeveEdge: 0x1a1416,
    cuff: 0x1a1416,
    skin: 0xe8c0aa,
    skinShade: 0xcfa08a,
    accent: 0xff3b4e,
    nail: 0x1b1b1b,
    tattoo: 0x141114,
    aura: 0xff4757
  },
  aura: { color: 0xff3b4e, color2: 0xff8f7a },
  techniques: [
    {
      id: 'dismantle',
      name: '해',
      nameEn: 'Dismantle',
      kanji: '解',
      dockLabel: '해',
      color: 0xf6f2ee,
      color2: 0xff8a8a,
      gestureId: 'stroke',
      pose: 'stroke',
      flashDuration: 1.5,
      castBanner: '해 · 解',
      bannerSub: '解 · Dismantle',
      slashPalette: [0xffffff, 0x0a0a0a, 0xff2f3a],
      range: Infinity,
      description: '검지 하나만 편 채 0.14초 유지하거나 옆·대각선으로 빠르게 휘두른다. 화면 정중앙 조준점 방향으로 백·흑·적 삼색의 예리한 참격선이 날아가 건물과 주령을 정밀하게 절단한다. (사거리 무제한 · 휘두름 방향은 칼날 기울기에만 반영)',
      effect: 'dismantle',
      params: { castTime: 0.08, width: 1.35, cuts: 4, fan: 0.5 },
      destruction: { mode: 'cut', radius: 1.35, force: 14, debris: 1.0, dust: 0.6 },
      camera: { shake: 0.28, fov: 4, duration: 0.35 },
      sound: { pattern: 'dismantle', dur: 0.45 }
    },
    {
      id: 'cleave',
      name: '팔',
      nameEn: 'Cleave',
      kanji: '捌',
      dockLabel: '팔',
      color: 0xff4b5c,
      color2: 0xffffff,
      gestureId: 'fist_open',
      pose: 'fist_open',
      flashDuration: 1.8,
      castBanner: '팔 · 捌',
      bannerSub: '捌 · Cleave',
      webSlash: true,
      range: Infinity,
      description: '주먹(접힘)에서 4~5손가락을 0.45초 안에 활짝 펼치거나 손을 앞으로 전진 버스트하면, 화면 정중앙 조준점 방향의 지점까지 거미줄·격자형 참격 아크가 연달아 난도질한다. (0.38초 쿨다운 · 사거리 무제한)',
      effect: 'cleave',
      params: { castTime: 0.1, radius: 4.2, hits: 6, interval: 0.1 },
      destruction: { mode: 'volley', radius: 4.2, force: 16, debris: 1.3, dust: 0.8 },
      camera: { shake: 0.55, fov: 6, duration: 0.7 },
      sound: { pattern: 'cleave', dur: 1.0 }
    },
    {
      id: 'space',
      name: '공간참',
      nameEn: 'Space Slash',
      kanji: '空',
      dockLabel: '공간참 空',
      color: 0xff1a2a,
      color2: 0xffd0d0,
      gestureId: 'v_swipe',
      pose: 'two_swipe',
      flashDuration: 2.0,
      castBanner: '공간참 · 空',
      bannerSub: '空 · Space Slash',
      spaceSlash: true,
      range: Infinity,
      description: '검지와 중지로 뚜렷한 브이(V)를 만들고(끝 간격이 붙인 2지보다 넓은 V자) 그 자세로 수평·사선·수직 어느 방향으로든 쓱 그으면 공간이 갈라진다. V를 0.25초 이상 들고 있으면 「공간참 준비 — V로 긋기!」와 조준선이 미리 표시된다. 발사 궤적은 항상 화면 정중앙 조준점 방향이며, 스와이프 방향은 균열의 시각적 기울기에만 반영된다. (사거리 무제한)',
      effect: 'space',
      params: { castTime: 0.08, radius: 3.2, width: 2.6 },
      destruction: { mode: 'space', radius: 3.2, force: 28, debris: 1.8, dust: 1.2 },
      camera: { shake: 1.0, fov: 10, duration: 0.8 },
      sound: { pattern: 'space', dur: 0.9 }
    },
    {
      id: 'fuga',
      name: '개',
      nameEn: 'Fuga (Open)',
      kanji: '開',
      dockLabel: '개 開',
      color: 0xff7a1a,
      color2: 0xffe0a3,
      gestureId: 'bow_draw',
      pose: 'bow_draw',
      flashDuration: 2.0,
      castBanner: '푸가 · 開',
      bannerSub: '開 · Fuga (Open)',
      furnaceFlame: true,
      firePillar: true,
      range: Infinity,
      description: '양손 활당기기 — 한 손을 주먹/느슨한 손으로 고정하고 다른 손과의 거리를 0.08 이상 벌리거나 당기며 펼치면, 검은 화로 불꽃이 화염 화살로 변해 화면 정중앙 조준점 방향으로 초고속 발사된다. 부딪히는 지점에 거대 불기둥과 초토화를 남긴다. (사거리 무제한)',
      effect: 'fuga',
      params: { castTime: 0.2, speed: 150, explosionRadius: 22 },
      destruction: { mode: 'fireball', radius: 22, force: 30, debris: 2.0, dust: 1.8 },
      camera: { shake: 1.2, fov: 12, duration: 1.0 },
      sound: { pattern: 'fuga', dur: 1.6 }
    },
    {
      id: 'shrine',
      name: '복마어주자',
      nameEn: 'Malevolent Shrine',
      kanji: '伏魔御廚子',
      glyph: '領',
      dockLabel: '복마어주자 領',
      color: 0xc21a2c,
      color2: 0xff6a5a,
      gestureId: 'a_frame',
      pose: 'a_frame',
      flashDuration: 2.6,
      castBanner: '영역전개 · 伏魔御廚子',
      bannerSub: '伏魔御廚子 · Malevolent Shrine',
      shrineRite: true,
      domain: true,
      description: '양손 윗손끝(중지·약지)을 맞대고 손목은 넓게 벌린 A-프레임 삼각형 텐트 수인을 0.35초 유지하면 영역전개 — 해골과 뿔·붉은 등롱·금장 지붕의 거대 신사가 내려앉고, 핏빛 하늘 아래 참격의 비가 쏟아진다. 12초 뒤 자동 종료되며, 다시 수인을 취하거나 領域 해제 버튼으로 조기 해제할 수 있다.',
      effect: 'shrine',
      params: { castTime: 1.4, radius: 44, duration: 12.0, slashInterval: 0.34 },
      destruction: { mode: 'shrine', radius: 44, force: 16, debris: 1.4, dust: 1.1 },
      camera: { shake: 0.7, fov: 10, duration: 1.4 },
      sound: { pattern: 'shrine', dur: 4.0 }
    }
  ]
};

export const CHARACTERS = [GOJO, SUKUNA];

export const CHARACTER_MAP = CHARACTERS.reduce((acc, c) => {
  acc[c.id] = c;
  return acc;
}, {});

export function getCharacter(id) {
  return CHARACTER_MAP[id] || CHARACTERS[0];
}

export function getTechnique(charId, techId) {
  const c = getCharacter(charId);
  return c.techniques.find((t) => t.id === techId) || null;
}

export function techniqueForGesture(charId, gestureId) {
  const c = getCharacter(charId);
  return c.techniques.find((t) => t.gestureId === gestureId) || null;
}

export const DEFAULT_SETTINGS = {
  quality: 'medium',      // 'low' | 'medium' | 'high'
  lighting: 'dusk',       // 'dusk'(황혼·시부야 블루아워, 기본) | 'night'(밤) | 'day'(주간)
  shadows: true,
  sensitivity: 1.0,       // 시야 회전 감도 (0.4 ~ 2.2)
  handTracking: false,    // 전면 카메라 손 인식
  gesturePad: true,       // 하단 수인 버튼 패드 표시
  sound: true,
  volume: 0.75
};
