/*
 * JUJUTSU: AWAKENING — Node 검증용 Three.js 로더 (테스트 전용, 앱 런타임과 무관)
 * ----------------------------------------------------------------------------
 * js/vendor/three.js 는 브라우저용 CDN 재수출 shim 이라 Node 가 https URL 을 직접 import 할 수 없습니다.
 * 브라우저와 완전히 같은 Three.js 버전(0.169.0)을 CDN 에서 한 번 받아 캐시한 뒤
 * Node 모듈로 돌려주는 파일 로더입니다. (무료 오픈소스 · 비용 0원)
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const CDN_RE = /^https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.169\.0\/build\/three\.module\.min\.js$/;

async function fetchThree() {
  const dir = join(tmpdir(), 'ja-three-cache');
  const file = join(dir, 'three.module.min.js');
  try {
    return await readFile(file, 'utf8');
  } catch (e) { /* 캐시 없음 → 다운로드 */ }
  const res = await fetch(CDN_RE.source.length ? 'https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.min.js' : '', { redirect: 'follow' });
  if (!res.ok) throw new Error('Three.js CDN 다운로드 실패: HTTP ' + res.status);
  const src = await res.text();
  await mkdir(dir, { recursive: true });
  await writeFile(file, src, 'utf8');
  return src;
}

export async function resolve(specifier, context, nextResolve) {
  if (CDN_RE.test(specifier)) {
    return { url: 'ja-three-shim:three', shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === 'ja-three-shim:three') {
    const src = await fetchThree();
    return { format: 'module', source: src, shortCircuit: true };
  }
  return nextLoad(url, context);
}
