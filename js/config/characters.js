/*
 * JUJUTSU: AWAKENING — 캐릭터·기술 데이터 (데이터 주도 설계) · v3.0.0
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
 *    추후 다른 캐릭터(예: 스쿠나 참고 영상 추가분)도 같은 필드만 채우면 동일 연출이 적용됩니다.
 */

export const GESTURE_LIBRARY = {
  both_open_front:  { id: 'both_open_front',  sides: 2, label: '양손 모두 5손가락을 확실히 펴 손바닥을 정면으로 0.35초 유지', short: '양손 활짝 유지' },
  open_to_fist:     { id: 'open_to_fist',     sides: 1, label: '한 손 5손가락을 확실히 편 채 유지 → 5손가락을 모두 접은 주먹으로 전환', short: '편 손→주먹' },
  point_thrust:     { id: 'point_thrust',     sides: 1, label: '검지 하나만 확실히 편 채 조준(READY) → 빠르게 손을 앞으로 찌르기', short: '검지 조준→찌르기' },
  flick:            { id: 'flick',            sides: 1, label: '검지 세운 채 엄지 끝·중지 끝을 맞닿게 유지 → 0.25초 안에 딱밤처럼 튕기기', short: '딱밥(핀치→스냅)' },
  twist:            { id: 'twist',            sides: 1, label: '검지·약지·소지는 접고 엄지·중지를 교차/밀착한 채 0.45초 유지', short: '엄지·중지 교차 유지' },
  stroke:           { id: 'stroke',           sides: 1, label: '검지 하나만 확실히 편 채 빠르고 곧게 허공 긋기 (긋는 방향 그대로 참격)', short: '검지 빠른 직선 긋기' },
  palm_point:       { id: 'palm_point',       sides: 1, label: '한 손 5손가락을 확실히 펴 손가락이 상대를 향하게 가리키기', short: '손바닥 가리키기' },
  bow_draw:         { id: 'bow_draw',         sides: 2, label: '엄지·검지·중지만 확실히 편 채 차지(0.22초/당기기) → 손을 확실히 펴면 발사', short: '3손가락 차지→펴기' },
  pray_middle_ring: { id: 'pray_middle_ring', sides: 2, label: '양손 손목을 붙이고 양손 모두 중지·약지만 확실히 편 채 0.4초 유지', short: '중지·약지 합장 유지' }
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
      color: 0x2f8cff,
      color2: 0xbfe3ff,
      gestureId: 'open_to_fist',
      pose: 'open_to_fist',
      flashDuration: 1.8,
      castBanner: '술식순전 · 蒼',
      bannerSub: '蒼 · Lapse: Blue',
      sixEyesFlash: true,
      vortex: true,
      description: '5손가락을 확실히 편 손을 주먹으로 접으면 공간을 움켜쥔다. 바라보는 방향의 지점까지 파편과 공기가 한 점으로 빨려 들어와 압축 붕괴한다. (사거리 무제한)',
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
      color: 0xff3b46,
      color2: 0xffc2b8,
      gestureId: 'point_thrust',
      pose: 'point_thrust',
      flashDuration: 1.6,
      castBanner: '술식반전 · 赫',
      bannerSub: '赫 · Reversal: Red',
      sixEyesFlash: true,
      whiteHotCore: true,
      description: '검지 하나만 세워 조준한 뒤 빠르게 찌르면 강한 반발력이 폭발한다. 백열 붉은 코어와 고속 충격파 링이 가리킨 지점의 모든 것을 방사형으로 날려 버린다. (사거리 무제한)',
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
      color: 0xb34bff,
      color2: 0xf0d4ff,
      gestureId: 'flick',
      pose: 'flick',
      flashDuration: 2.2,
      castBanner: '허식 · 茈',
      bannerSub: '茈 · Hollow Purple',
      sixEyesFlash: true,
      dualityFusion: true,
      description: '엄지·중지 끝을 맞댄 뒤 딱밤처럼 튕기면 푸른 창과 붉은 혁이 좌우에서 맞부딪혀 융합된 보라빛 구체가 발사된다. 직선상의 모든 것을 소멸시킨다. (사거리 무제한)',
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
      color: 0x7a5cff,
      color2: 0xffffff,
      gestureId: 'twist',
      pose: 'twist',
      flashDuration: 2.6,
      castBanner: '영역전개 · 無量空處',
      bannerSub: '無量空處 · Unlimited Void',
      sixEyesFlash: true,
      galaxyDome: true,
      description: '엄지와 중지를 교차한 채 0.45초 유지하면 영역전개 — 빛줄기가 쏟아지는 검은 우주/백색 은하 정보 공간. 색이 반전되고 주령은 완전 정지 후 산산조각 난다.',
      effect: 'void',
      params: { castTime: 1.2, radius: 46, duration: 14 },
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
  theme: '해 · 팔 · 개 — 보이지 않는 참격과 검은 화로의 불꽃',
  description: '검은 주술 문신과 기모노 소매. 검지로 그은 방향을 따라 갈라지는 해(解), 격자처럼 난도질하는 팔(捌), 검은 화로 불꽃에서 태어난 화살 개(開), 해골·봉·등롱의 붉은 신사 복마어주자.',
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
      color: 0xf6f2ee,
      color2: 0xff8a8a,
      gestureId: 'stroke',
      pose: 'stroke',
      flashDuration: 1.5,
      castBanner: '해 · 解',
      bannerSub: '解 · Dismantle',
      slashPalette: [0xffffff, 0x0a0a0a, 0xff2f3a],
      description: '검지 하나만 편 채 빠르고 곧게 허공을 긋는다. 그은 방향 그대로 백·흑·적 삼색의 예리한 참격선이 날아가 건물과 주령을 정밀하게 절단한다. (사거리 무제한)',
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
      color: 0xff4b5c,
      color2: 0xffffff,
      gestureId: 'palm_point',
      pose: 'palm_point',
      flashDuration: 1.8,
      castBanner: '팔 · 捌',
      bannerSub: '捌 · Cleave',
      webSlash: true,
      description: '5손가락을 펴 상대를 가리키면 가리킨 곳까지 거미줄·격자형 참격 아크가 연달아 난도질한다. (사거리 무제한)',
      effect: 'cleave',
      params: { castTime: 0.1, radius: 4.2, hits: 6, interval: 0.1 },
      destruction: { mode: 'volley', radius: 4.2, force: 16, debris: 1.3, dust: 0.8 },
      camera: { shake: 0.55, fov: 6, duration: 0.7 },
      sound: { pattern: 'cleave', dur: 1.0 }
    },
    {
      id: 'fuga',
      name: '개',
      nameEn: 'Fuga (Open)',
      kanji: '開',
      color: 0xff7a1a,
      color2: 0xffe0a3,
      gestureId: 'bow_draw',
      pose: 'bow_draw',
      flashDuration: 2.0,
      castBanner: '푸가 · 開',
      bannerSub: '開 · Fuga (Open)',
      furnaceFlame: true,
      description: '엄지·검지·중지만 편 채 2단계 차지를 완성한 뒤 손을 확실히 펴면, 검은 화로 불꽃이 백·주황빛 화살로 변해 발사된다. 부딪히는 지점에 거대한 버섯구름 화염 폭발과 잔불을 남긴다. (사거리 무제한)',
      effect: 'fuga',
      params: { castTime: 0.8, speed: 74, explosionRadius: 22 },
      destruction: { mode: 'fireball', radius: 22, force: 30, debris: 2.0, dust: 1.8 },
      camera: { shake: 1.2, fov: 12, duration: 1.0 },
      sound: { pattern: 'fuga', dur: 1.6 }
    },
    {
      id: 'shrine',
      name: '복마어주자',
      nameEn: 'Malevolent Shrine',
      kanji: '伏魔御廚子',
      color: 0xc21a2c,
      color2: 0xff6a5a,
      gestureId: 'pray_middle_ring',
      pose: 'pray_middle_ring',
      flashDuration: 2.6,
      castBanner: '영역전개 · 伏魔御廚子',
      bannerSub: '伏魔御廚子 · Malevolent Shrine',
      shrineRite: true,
      description: '양손 손목을 붙여 중지·약지만 편 채 0.4초 유지하면 영역전개 — 해골과 뿔·붉은 등롱·금장 지붕의 거대 신사가 내려앉고, 핏빛 하늘 아래 참격의 비가 쏟아진다.',
      effect: 'shrine',
      params: { castTime: 1.4, radius: 44, duration: 14, slashInterval: 0.34 },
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
