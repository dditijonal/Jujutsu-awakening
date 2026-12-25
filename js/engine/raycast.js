/*
 * JUJUTSU: AWAKENING — 레이캐스트 수학 (순수 함수 · Three.js 의존 없음 → Node 단위 검사 가능)
 * ==============================================================================
 * 모든 공격기의 "사거리 무제한" 판정에 사용합니다.
 *  - rayAABB   : 광선(origin + dir·t, dir 단위벡터) ↔ 축 정렬 박스(AABB) 최근접 교점 t (없으면 -1)
 *  - raySphere : 광선 ↔ 구 최근접 교점 t (없으면 -1, 시작점이 구 안이면 0)
 *  - pickNearest : 여러 후보(t) 중 최소값 선택 헬퍼
 */

export function rayAABB(ox, oy, oz, dx, dy, dz, minX, minY, minZ, maxX, maxY, maxZ) {
  let tmin = 0;
  let tmax = Infinity;

  if (Math.abs(dx) < 1e-9) {
    if (ox < minX || ox > maxX) return -1;
  } else {
    let t1 = (minX - ox) / dx;
    let t2 = (maxX - ox) / dx;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }

  if (Math.abs(dy) < 1e-9) {
    if (oy < minY || oy > maxY) return -1;
  } else {
    let t1 = (minY - oy) / dy;
    let t2 = (maxY - oy) / dy;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }

  if (Math.abs(dz) < 1e-9) {
    if (oz < minZ || oz > maxZ) return -1;
  } else {
    let t1 = (minZ - oz) / dz;
    let t2 = (maxZ - oz) / dz;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }

  return tmin;
}

export function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const ex = ox - cx, ey = oy - cy, ez = oz - cz;
  const b = ex * dx + ey * dy + ez * dz;
  const c = ex * ex + ey * ey + ez * ez - r * r;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  const t0 = -b - s;
  if (t0 >= 0) return t0;
  const t1 = -b + s;
  if (t1 >= 0) return 0; // 시작점이 구 내부
  return -1;
}

/** 후보 {t, ...} 배열에서 최소 t(>=0, <=maxT)를 가진 항목을 반환 */
export function pickNearest(candidates, maxT = Infinity) {
  let best = null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (!c || c.t < 0 || c.t > maxT) continue;
    if (!best || c.t < best.t) best = c;
  }
  return best;
}
