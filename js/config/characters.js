/*
 * JUJUTSU: AWAKENING — 캐릭터·기술 데이터 (데이터 주도 설계)
 * ============================================================
 * 새로운 캐릭터를 추가하고 싶다면 이 파일의 CHARACTERS 배열에 객체 하나만 추가하면 됩니다.
 *  - id            : 내부 식별자 (영문 소문자)
 *  - techniques[]  : 기술 목록. 각 기술은 손동작(gesture) / 3D 이펙트(effect) /
 *                    파괴 방식(destruction) / 카메라 연출(camera) / 사운드(sound)를 가집니다.
 *  - arm           : 1인칭 3D 손 모델의 소매·피부·포인트 색상
 *
 * ※ 체력·경험치·레벨·점수·쿨타임은 이 게임에 존재하지 않습니다. 모든 기술은 제한 없이 연속 사용합니다.
 */

export const GESTURE_LIBRARY = {
  v:          { id: 'v',          sides: 1, label: '한 손으로 브이(V) 사인',          short: 'V 사인' },
  open:       { id: 'open',       sides: 1, label: '한 손 다섯 손가락을 크게 펴기',    short: '손바닥 펴기' },
  fist:       { id: 'fist',       sides: 1, label: '한 손 주먹 쥐기',                 short: '주먹' },
  knife:      { id: 'knife',      sides: 1, label: '네 손가락을 붙여 편 손날(엄지 접기)', short: '손날' },
  bow:        { id: 'bow',        sides: 2, label: '한 손 주먹 + 한 손 검지로 활시위 당기기', short: '활시위' },
  both_v:     { id: 'both_v',     sides: 2, label: '양손 브이(V) 사인을 가까이 모으거나 교차', short: '양손 V' },
  both_knife: { id: 'both_knife', sides: 2, label: '양손 손날을 겹쳐 X자로 교차',       short: '양손 손날' },
  both_open:  { id: 'both_open',  sides: 2, label: '양손을 펴서 손바닥을 맞대기(합장)', short: '합장' }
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
  theme: '무하한 · 무량공처 — 푸른 공간 왜곡과 무한의 정보',
  description: '공간을 흡인하는 창(蒼), 반발하는 혁(赫), 둘을 합친 허식 자(茈), 그리고 무한의 정보로 가득한 영역전개 무량공처.',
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
      gestureId: 'v',
      pose: 'v',
      flashDuration: 1.5,
      description: '무한의 공간 장벽을 펼쳐 주령의 공격과 파편을 무한히 늦춰 막아낸다. (재발동으로 유지 시간 갱신)',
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
      gestureId: 'open',
      pose: 'open',
      flashDuration: 1.8,
      description: '손바닥을 펴 공간을 움켜쥔다. 주변 건물과 파편을 한 점으로 끌어당긴 뒤 뭉개 버린다.',
      effect: 'blue',
      params: { castTime: 0.7, distance: 15, orbRadius: 2.4, radius: 13 },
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
      gestureId: 'fist',
      pose: 'fist',
      flashDuration: 1.6,
      description: '주먹을 쥐어 강한 반발력을 폭발시킨다. 바라보는 지점에서 방사형으로 모든 것을 날려 버린다.',
      effect: 'red',
      params: { castTime: 0.15, distance: 13, radius: 11 },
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
      gestureId: 'both_v',
      pose: 'both_v',
      flashDuration: 2.2,
      description: '창(蒼)과 혁(赫)을 합쳐 거대한 보라빛 구체를 발사한다. 직선상의 모든 것을 소멸시킨다.',
      effect: 'purple',
      params: { castTime: 0.95, speed: 62, maxDist: 170, orbRadius: 3.0, pathRadius: 6.5, endRadius: 17 },
      destruction: { mode: 'beam', radius: 6.5, range: 170, force: 10, debris: 0.6, dust: 1.0, endRadius: 17 },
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
      gestureId: 'both_open',
      pose: 'pray',
      flashDuration: 2.6,
      description: '영역전개 — 무한의 정보가 쏟아지는 우주 공간. 공간의 색이 반전되고 주령은 정보 과부하로 멈춰 선다.',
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
  theme: '해 · 팔 · 개 — 보이지 않는 참격과 불의 화살',
  description: '보이지 않는 참격 해(解)와 팔(捌), 활시위처럼 당겨 쏘는 불꽃의 화살 개(開), 그리고 붉은 신사가 내려앉는 영역전개 복마어주자.',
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
      gestureId: 'knife',
      pose: 'knife',
      flashDuration: 1.5,
      description: '손날로 베어낸다. 보이지 않는 참격이 바라보는 방향의 건물과 주령을 정밀하게 절단한다.',
      effect: 'dismantle',
      params: { castTime: 0.08, range: 42, width: 1.35, cuts: 4, fan: 0.5 },
      destruction: { mode: 'cut', radius: 1.35, range: 42, force: 14, debris: 1.0, dust: 0.6 },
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
      gestureId: 'both_knife',
      pose: 'both_knife',
      flashDuration: 1.8,
      description: '양손 손날을 교차해 근거리의 대상을 연속으로 난도질한다. 대상에 맞춰 참격이 적응한다.',
      effect: 'cleave',
      params: { castTime: 0.1, range: 9, radius: 4.2, hits: 6, interval: 0.1 },
      destruction: { mode: 'volley', radius: 4.2, range: 9, force: 16, debris: 1.3, dust: 0.8 },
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
      gestureId: 'bow',
      pose: 'bow',
      flashDuration: 2.0,
      description: '활시위를 당겨 불꽃의 화살을 쏜다. 착탄점에서 대폭발과 함께 모든 것을 태워 버린다.',
      effect: 'fuga',
      params: { castTime: 0.8, speed: 74, maxDist: 110, explosionRadius: 22 },
      destruction: { mode: 'fireball', radius: 22, range: 110, force: 30, debris: 2.0, dust: 1.8 },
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
      gestureId: 'both_open',
      pose: 'pray',
      flashDuration: 2.6,
      description: '영역전개 — 붉은 신사가 내려앉고, 하늘이 핏빛으로 물들며, 영역 안 모든 것을 끊임없는 참격이 베어낸다.',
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
  shadows: true,
  sensitivity: 1.0,       // 시야 회전 감도 (0.4 ~ 2.2)
  handTracking: false,    // 전면 카메라 손 인식
  gesturePad: true,       // 하단 수인 버튼 패드 표시
  sound: true,
  volume: 0.75
};
