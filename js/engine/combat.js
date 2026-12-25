/*
 * JUJUTSU: AWAKENING — 주령(보스) 피격/소멸 판정 (순수 로직 · Three.js 의존 없음 → Node 단위 검사 가능)
 * ==============================================================================
 * · 체력바·데미지 숫자·점수는 화면에 표시하지 않습니다. 아래 hp 는 내부 수치일 뿐입니다.
 * · 충분한 피격이 누적되거나, 치명타(force >= 34) / 영역전개(void·shrine) /
 *   허식 자(purple) / 개 직격(fireball)을 맞으면 주령은 산산조각 폭발과 함께 완전히 소멸합니다.
 * · 한 번 소멸한 주령은 다시 조립되지 않습니다. (사용자 피드백 #3)
 */

export const BOSS_MAX_HP = 100;
export const BOSS_LETHAL_FORCE = 34;
export const BOSS_LETHAL_KINDS = ['void', 'shrine', 'purple', 'fireball'];

export function createBossCombatState() {
  return { hp: BOSS_MAX_HP, maxHp: BOSS_MAX_HP, hits: 0 };
}

/**
 * 피격 1회를 내부 수치에 반영하고 결과를 반환합니다.
 * @param {{hp:number,maxHp:number,hits:number}} state
 * @param {{kind?:string, force?:number}} info
 * @returns {{damage:number, lethal:boolean, dead:boolean, kind:string}}
 */
export function applyBossHit(state, info = {}) {
  const force = Number.isFinite(info.force) ? info.force : 12;
  const kind = info.kind || 'blast';

  if (BOSS_LETHAL_KINDS.includes(kind) || force >= BOSS_LETHAL_FORCE) {
    state.hp = 0;
    state.hits += 1;
    return { damage: state.maxHp, lethal: true, dead: true, kind };
  }

  let dmg = 18 + force * 1.2;
  if (kind === 'cut') dmg = 14 + force * 1.0;
  else if (kind === 'reflect') dmg = 55;
  else if (kind === 'implode') dmg = 18 + force * 1.2;

  state.hp = Math.max(0, state.hp - dmg);
  state.hits += 1;
  return { damage: dmg, lethal: false, dead: state.hp <= 0, kind };
}
