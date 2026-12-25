#!/usr/bin/env node
/*
 * JUJUTSU: AWAKENING — 정적 검증 스크립트 (npm run check)
 * 1) 모든 .js 모듈 구문 검사 (node --check)
 * 2) 상대 import 경로 / index.html·sw.js 참조 파일 존재 확인
 * 3) index.html 의 id 와 main.js 의 $('...') 참조 일치 확인
 * 4) manifest.json 유효성 + 아이콘 존재 확인
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let errors = 0;
let checks = 0;

function ok(msg) { checks++; }
function fail(msg) { errors++; console.error('  ✗ ' + msg); }
function section(title) { console.log('\n■ ' + title); }

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'scripts') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const allFiles = walk(ROOT);
const jsFiles = allFiles.filter((f) => f.endsWith('.js'));
const rel = (p) => relative(ROOT, p).replace(/\\/g, '/');

/* 1) 구문 검사 */
section('1. JS 구문 검사 (node --check)');
for (const f of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
    ok();
  } catch (e) {
    fail(`${rel(f)} — ${(e.stderr || '').toString().split('\n').slice(0, 3).join(' ')}`);
  }
}
console.log(`  검사한 JS 파일: ${jsFiles.length}개`);

/* 2) import 경로 검사 */
section('2. import 경로 · index.html · sw.js 참조 무결성');
const importRe = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]\s*\)?/g;
for (const f of jsFiles) {
  const src = readFileSync(f, 'utf8');
  let m;
  while ((m = importRe.exec(src))) {
    const spec = m[1];
    if (/^(https?:|data:)/.test(spec)) { ok(); continue; }
    if (!spec.startsWith('.')) continue;
    const target = resolve(dirname(f), spec);
    if (existsSync(target)) ok();
    else fail(`${rel(f)} → 없는 import 대상: ${spec}`);
  }
  // 동적 CDN import 문자열 최소 확인
  if (src.includes('cdn.jsdelivr.net') || src.includes('mediapipe')) ok();
}

const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const refRe = /(?:href|src)="(\.\/[^"]+)"/g;
let rm;
while ((rm = refRe.exec(html))) {
  const target = join(ROOT, rm[1].replace(/^\.\//, ''));
  if (existsSync(target)) ok();
  else fail(`index.html → 없는 참조: ${rm[1]}`);
}

const swSrc = readFileSync(join(ROOT, 'sw.js'), 'utf8');
const shellMatch = swSrc.match(/APP_SHELL\s*=\s*\[([\s\S]*?)\];/);
if (shellMatch) {
  const items = [...shellMatch[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  for (const it of items) {
    if (it === './') continue;
    const target = join(ROOT, it.replace(/^\.\//, ''));
    if (existsSync(target)) ok();
    else fail(`sw.js APP_SHELL → 없는 파일: ${it}`);
  }
  // 프로젝트의 모든 js 파일이 APP_SHELL 에 있는지
  for (const f of jsFiles) {
    const r = './' + rel(f);
    if (r === './sw.js') continue;
    if (!items.includes(r)) fail(`sw.js APP_SHELL 에 누락된 파일: ${r}`);
  }
  console.log(`  APP_SHELL 항목: ${items.length}개`);
} else fail('sw.js 에서 APP_SHELL 을 찾지 못함');

/* 3) index.html id ↔ main.js 참조 */
section('3. index.html id ↔ main.js $() 참조');
const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((x) => x[1]));
const mainSrc = readFileSync(join(ROOT, 'js/main.js'), 'utf8');
// 모달 등 main.js 가 동적으로 생성하는 HTML의 id 도 유효 id 로 인정
const dynamicIds = new Set([...mainSrc.matchAll(/\bid="([^"]+)"/g)].map((x) => x[1]));
const usedIds = new Set([...mainSrc.matchAll(/\$\('([^']+)'\)/g)].map((x) => x[1]));
let missing = 0;
for (const id of usedIds) {
  if (!htmlIds.has(id) && !dynamicIds.has(id)) { fail(`main.js 가 참조하는 id="#${id}" 가 index.html/동적 HTML 에 없음`); missing++; }
  else ok();
}
console.log(`  index.html id: ${htmlIds.size}개 · 동적 id: ${dynamicIds.size}개 · main.js 참조 id: ${usedIds.size}개 (누락 ${missing})`);

/* 4) manifest */
section('4. manifest.json / PWA');
try {
  const man = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
  ok();
  for (const ic of man.icons || []) {
    const p = join(ROOT, ic.src.replace(/^\.\//, ''));
    if (existsSync(p)) ok(); else fail(`manifest icon 없음: ${ic.src}`);
  }
  if (!man.start_url) fail('manifest start_url 없음');
  console.log(`  name="${man.name}", display=${man.display}, icons=${(man.icons || []).length}`);
} catch (e) {
  fail('manifest.json 파싱 실패: ' + e.message);
}

/* 5) 필수 모듈 존재 */
section('5. 필수 모듈 존재 확인');
const required = [
  'index.html', 'manifest.json', 'sw.js', 'styles.css',
  'js/main.js', 'js/config/characters.js', 'js/engine/renderer.js', 'js/engine/world.js',
  'js/engine/destruction.js', 'js/engine/player.js', 'js/engine/handTracking.js',
  'js/engine/techniques.js', 'js/engine/boss.js', 'js/engine/audio.js', 'README_KO.md'
];
for (const r of required) {
  if (existsSync(join(ROOT, r))) ok(); else fail('필수 파일 누락: ' + r);
}

console.log(`\n결과: ${errors === 0 ? '✅ 통과' : '❌ 실패'} (검사 ${checks}건, 오류 ${errors}건)`);
process.exit(errors === 0 ? 0 : 1);
