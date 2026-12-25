/*
 * JUJUTSU: AWAKENING — 캐릭터·기술 데이터 (데이터 주도 설계) · v2.0.0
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
 */

export const GESTURE_LIBRARY = {
  both_open_front:  { id: 'both_open_front',  sides: 2, label: '양손 다 쫙 펴서 카메라에 비추기',                 short: '양손 활짝' },
  open_to_fist:     { id: 'open_to_fist',     sides: 1, label: '한 손바닥을 폈다가 주먹으로 접기',               short: '펴기→접기' },
  point_thrust:     { id: 'point_thrust',     sides: 1, label: '검지손가락을 일자로 들었다가 삿대질하듯 찌르기', short: '검지→찌르기' },
  flick:            { id: 'flick',            sides: 1, label: '엄지·중지 끝을 붙였다가 딱밤 치듯 튕기기',      short: '딱밤' },
  twist:            { id: 'twist',            sides: 1, label: '엄지와 중지를 꼬기',                             short: '엄지·중지 꼬기' },
  stroke:           { id: 'stroke',           sides: 1, label: '검지로 허공 긋기 — 긋는 방향으로 참격',         short: '허공 긋기' },
  palm_point:       { id: 'palm_point',       sides: 1, label: '손바닥을 펴서 손가락 있는 쪽으로 상대 가리키기', short: '손바닥 가리키기' },
  bow_draw:         { id: 'bow_draw',         sides: 2, label: '엄지·검지·중지를 편 뒤 활시위 당기기 → 손 펴면 발사', short: '활시위' },
  pray_middle_ring: { id: 'pray_middle_ring', sides: 2, label: '양손 맞대되 검지·새끼는 접고 중지·약지만 펴기', short: '중지·약지 합장' }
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
      gestureId: 'both_open_front',
      pose: 'both_open_front',
      flashDuration: 1.5,
      description: '양손을 활짝 펴 카메라에 비추면 무한의 공간 장벽이 펼쳐진다. 주령의 공격과 파편을 무한히 늦춰 막아낸다. (재발동으로 유지 시간 갱신)',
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
      description: '손바닥을 폈다가 주먹으로 접으면 공간을 움켜쥔다. 바라보는 방향의 무엇이든 부딪히는 그 지점까지 날아가 흡인 후 뭉개 버린다. (사거리 무제한)',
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
      description: '검지를 세웠다가 삿대질하듯 찌르면 강한 반발력이 폭발한다. 가리킨 방향의 무엇이든 부딪히는 지점에서 방사형으로 모든 것을 날려 버린다. (사거리 무제한)',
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
      description: '엄지와 중지 끝을 붙였다가 딱밤 치듯 튕기면 창(蒼)과 혁(赫)이 합쳐진 보라빛 구체가 발사된다. 부딪히는 곳까지 날아가 직선상의 모든 것을 소멸시킨다. (사거리 무제한)',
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
      description: '엄지와 중지를 꼬면 영역전개 — 무한의 정보가 쏟아지는 우주 공간. 공간의 색이 반전되고 주령은 정보 과부하로 산산조각 난다.',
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
  description: '검지로 그은 방향을 따라 베어내는 해(解)와 손바닥으로 가리켜 난도질하는 팔(捌), 활시위를 당겨 쏘는 불꽃의 화살 개(開), 그리고 붉은 신사가 내려앉는 영역전개 복마어주자.',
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
      description: '검지로 허공을 긋는다. 그은 방향으로 보이지 않는 참격이 부딪히는 지점까지 날아가 건물과 주령을 정밀하게 절단한다. (사거리 무제한)',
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
      description: '손바닥을 펴 손가락 있는 쪽으로 상대를 가리키면, 가리킨 곳까지 날아가 대상에 맞춰 연속으로 난도질한다. (사거리 무제한)',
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
      description: '엄지·검지·중지를 편 채 활시위를 당기듯 하다가, 화살을 잡고 있던 손을 펴면 불꽃의 화살이 발사된다. 부딪히는 지점에서 대폭발과 함께 모든 것을 태워 버린다. (사거리 무제한)',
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
      description: '양손을 맞대되 검지·새끼는 접고 중지·약지만 펴면 영역전개 — 붉은 신사가 내려앉고, 하늘이 핏빛으로 물들며, 영역 안 모든 것을 끊임없는 참격이 베어낸다.',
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
