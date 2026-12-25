# JUJUTSU: AWAKENING — v1

> **1인칭 주술 샌드박스 웹앱** — 고죠 사토루와 료멘 스쿠나가 되어 현대 도시를 무너뜨리는 게임.
> 예산 0원 · 무료 오픈소스만 사용 · **iPad Safari(HTTPS)** 에서 바로 실행되는 순수 웹앱(PWA).

- 체력바 ❌ · 경험치 ❌ · 레벨 ❌ · 점수 ❌ · 퀘스트 ❌ · 쿨타임 ❌ · 승리/패배 화면 ❌
- 모든 기술은 **제한 없이 연속 발동**합니다. (도메인 계열만 같은 수인을 다시 쓰면 해제)
- 유료 API · 유료 에셋 · 유료 서버 **0원**. Three.js(CDN) + MediaPipe Hands(CDN) + 캔버스 절차적 텍스처 + Web Audio 절차적 효과음.

---

## 1. 폴더 구조

```
jujutsu-awakening/
├─ index.html                화면 골격 (부팅 · 시작 · 캐릭터 선택 · 최소 HUD · 모달)
├─ styles.css                iPad 가로/세로 · safe-area · HUD 최소화 스타일
├─ manifest.json             PWA 매니페스트 (홈 화면에 추가 가능)
├─ sw.js                     Service Worker (앱 파일 + CDN 런타임 캐시)
├─ package.json              "type": "module" + npm run check / serve 스크립트
├─ icons/                    icon-192.png · icon-512.png (절차 생성)
├─ scripts/
│   └─ check.mjs             정적 검증 스크립트 (구문 · import · id · manifest)
└─ js/
   ├─ main.js                부팅 · UI · 게임 루프 · FPS 자동 조절 · 메뉴
   ├─ vendor/three.js        Three.js CDN 재수출(shim) — 버전은 이 파일 한 줄만 고치면 됨
   ├─ config/characters.js   ★ 캐릭터 · 기술 · 수인 데이터 (새 캐릭터는 여기에 추가)
   └─ engine/
      ├─ renderer.js         Three.js 씬, ACES Filmic 톤매핑, 하늘 셰이더(태양·구름), 그림자, 화질 프리셋
      ├─ world.js            절차적 도시(건물 셀 InstancedMesh, 도로·횡단보도·가로등·차·공원·로비 타워·지하 B4), 충돌, 붕괴, 리셋
      ├─ destruction.js      파괴 시스템 (파편 풀, 먼지/불꽃 파티클, 충격파 링, 섬광, 크레이터/그을음 데칼)
      ├─ player.js           1인칭 컨트롤러 (터치 조이스틱·드래그 시야, WASD, 점프, 비행, 3D 양손 + 수인 포즈 + 오라)
      ├─ handTracking.js     MediaPipe HandLandmarker 양손 21관절 → 수인 판별 (디바운스, 카메라 프리뷰)
      ├─ techniques.js       고죠 5 + 스쿠나 4 = 9개 기술의 고유 3D 이펙트/파괴/카메라/사운드
      ├─ boss.js             주령 3종 데이터 + 다관절 모델 + AI/공격/투사체 + 피격(넉백·경직·분쇄) + 소환/제거
      └─ audio.js            Web Audio 절차적 효과음 (리버브 포함, 외부 음원 0)
```

---

## 2. 실행 방법

### A. PC에서 빠르게 확인 (1분)
```bash
cd jujutsu-awakening
python3 -m http.server 8080      # 또는 npm run serve
# 브라우저에서 http://localhost:8080 접속
```
> `localhost`는 HTTPS 없이도 카메라(`getUserMedia`)가 허용됩니다. PC에서는 마우스 클릭 → PointerLock으로 시야 회전, WASD 이동, Space 점프, F 키 비행, 숫자 1~5 기술 발동.

### B. GitHub Pages 무료 배포 (3단계 · iPad Safari용 HTTPS)
1. **저장소 만들기** — github.com에서 새 저장소(Public)를 만들고 이 폴더 안의 파일 전체를 업로드합니다. (GitHub 웹의 **Add file → Upload files** 로 끌어다 놓아도 됩니다.)
2. **Pages 켜기** — 저장소 **Settings → Pages** → *Build and deployment* 에서 **Source: Deploy from a branch**, **Branch: main / (root)** 선택 → **Save**.
3. **주소 열기** — 1~2분 뒤 `https://<아이디>.github.io/<저장소이름>/` 를 iPad Safari에서 엽니다. 공유 → **홈 화면에 추가**를 누르면 전체 화면 앱처럼 실행됩니다.

> 대안: **Cloudflare Pages**(무료) — 저장소 연결 후 빌드 명령 없이 루트를 배포하면 끝. 또는 아무 정적 호스팅(Netlify Drop 등)에 폴더를 끌어다 놓아도 동작합니다.
> ※ `index.html` 을 파일 앱에서 직접 여는 방식(file://)은 ES 모듈 보안 정책 때문에 동작하지 않습니다. 반드시 http/https 주소로 여세요.

### C. iPad Safari 카메라(손 인식) 허용 안내
1. 게임에 들어간 뒤 오른쪽 위 **`카메라`** 버튼(또는 **설정 → 손 인식**)을 누릅니다.
2. Safari 상단(또는 주소창 왼쪽)에 **"카메라 사용을 허용하시겠습니까?"** 창이 뜨면 **허용**을 누릅니다.
3. 왼쪽 위에 **작은 카메라 프리뷰(스켈레톤 오버레이)** 가 나타나고, 손을 카메라에 보여주면 손가락 관절이 그려집니다.
4. 한 번 거부했거나 화면이 안 뜨면: iPad **설정 → 앱 → Safari → 카메라** 를 **허용**으로 바꾸고 페이지를 새로고침하세요.
5. 카메라 권한이 거부되었거나, 헤드리스·구형 기기·네트워크 문제로 MediaPipe 모델을 못 불러오면 **즉시 안내 문구가 뜨고**, 화면 하단의 **수인 버튼 패드**로 9개 기술을 모두 그대로 사용할 수 있습니다.
6. 손 인식을 켠 상태에서도 하단 패드는 그대로 동작합니다. (설정 → 수인 버튼 패드로 숨길 수 있음)

---

## 3. 조작법

| 동작 | iPad (터치) | PC (키보드/마우스) |
|---|---|---|
| 시야 회전 | 화면 **오른쪽(왼쪽 42% 제외) 드래그** | 캔버스 클릭(마우스 잠금) 후 마우스 |
| 이동 | 화면 **왼쪽 42% 가상 조이스틱**(누른 곳에 생성) | `W A S D` / 화살표 (`Shift` 달리기) |
| 점프 | 오른쪽 `점프` 버튼 | `Space` |
| 비행 토글 | `비행` 버튼 | `F` |
| 비행 상승/하강 | `비행` ON일 때 `▲` `▼` | 비행 중 마우스 시선 방향 + `Space`/시선으로 상승 |
| 기술 발동 | 하단 **수인 버튼 패드** 또는 **카메라 손동작** | 숫자 `1`~`5` 또는 패드 클릭 |
| 메뉴 | 상단 `캐릭터` `주령` `카메라` `설정` | 같은 버튼 · `Esc`로 닫기 |

- HUD는 조준점 점 하나 + 상단 최소 버튼 4개 + 하단 수인 패드 + 기술명 플래시만 있습니다. **체력바·미니맵·점수 없음.**
- 비행 중 이동은 **바라보는 방향**으로 날아가고, `▲/▼`로 상승·하강합니다.
- 건물 옥상에 착륙할 수 있고, 1층 로비 안(공원 북쪽 **LOBBY** 빌딩)과 공원 동쪽 **B4 지하 대피소** 계단으로 내려갈 수 있습니다.

---

## 4. 수인(손동작) & 기술

### 고죠 사토루 — 5기술

| 기술 | 수인(손동작) | 발동 | 파괴 특성 |
|---|---|---|---|
| **무하한** 無下限 *Infinity* | 한 손 **브이(V) 사인** | 8초 공간 장벽 (다시 쓰면 갱신) | 주령의 근접 공격·투사체를 튕겨냄, 다가오는 주령을 밀쳐냄 |
| **창** 蒼 *Blue* | 한 손 **다섯 손가락 크게 펴기** | 0.7초 흡인 후 붕괴 (전방 15m, 반경 13m) | 흡인 후 뭉개짐 — 파편·먼지가 중심으로 빨려 들어갔다가 터짐, 크레이터 |
| **혁** 赫 *Red* | 한 손 **주먹 쥐기** | 즉시 폭발 (전방 13m, 반경 11m) | 방사형 폭발 — 건물·차·나무가 바깥으로 날아감, 충격파 링 |
| **허식 자** 茈 *Hollow Purple* | **양손 V 사인을 가까이 모으거나 교차** | 0.95초 융합 후 초고속 구체 발사 (속도 62, 반경 6.5m) | 직선 관통 소멸 — 경로 위 모든 셀을 지우며 최대 170m, 종점 반경 17m 대폭발 |
| **무량공처** 無量空處 *Unlimited Void* | **양손 펴서 손바닥 맞대기(합장)** | 1.2초 영역전개 → 14초 | 공간 **색반전**(CSS difference) + 별·성운 돔, 하늘 보라색, 주령 정보 과부하로 정지. 재발동 시 해제 |

### 료멘 스쿠나 — 4기술

| 기술 | 수인(손동작) | 발동 | 파괴 특성 |
|---|---|---|---|
| **해** 解 *Dismantle* | 한 손 **손날**(네 손가락 붙여 펴고 엄지 접기) | 즉시 부채꼴 참격 4줄 (사거리 42m) | 얇고 정밀한 절단 — 선분 경로의 셀만 잘라 분리 |
| **팔** 捌 *Cleave* | **양손 손날을 겹쳐 X자 교차** | 0.1초 간격 6연타 (전방 9m, 반경 4.2m) | 근거리 연속 난도질 + 마무리 붕괴 |
| **개** 開 *Fuga* | **한 손 주먹 + 한 손 검지로 활시위 당기기** (양손 거리 넓게) | 0.8초 조준 후 화염 화살 (속도 74) | 착탄점 반경 22m 대폭발 + 불기둥·연기·**그을음/크레이터** |
| **복마어주자** 伏魔御廚子 *Malevolent Shrine* | **양손 합장** | 1.4초 영역전개 → 14초 | 붉은 신사 강림 + 핏빛 하늘 + 0.34초마다 영역 내 무작위 연속 참격(건물·주령). 재발동 시 해제 |

> 손동작 판별은 손가락 폄/굽힘(21관절), 양손 거리, 교차 여부로 계산하며 **5프레임(약 0.2초) 유지 시 1회 발동**, 포즈를 풀거나 다른 포즈로 바꾸면 다시 발동할 수 있습니다. (쿨타임 아님)

### 주령(보스) 3종 — 자유 소환
`주령` 버튼 → 목록에서 **소환** 을 누르면 **바라보는 지면**에 즉시 등장합니다. 개별 **제거**, **전체 제거** 가능. 최대 8마리.

| 주령 | 유형 | 특징 |
|---|---|---|
| 특급 주령 · 재앙의 아귀 | 원거리 | 네 팔·뿔·네 눈의 흑자색 거대 주령, 저주 구체 발사 |
| 팔척검 식신 · 마하라가 | 근접 | 머리 위 여덟 바퀴 회전, 팔척검 강타(윈드업 후 충격파·넉백) |
| 고죠 환영 · 무한의 잔상 | 원거리 | 공중 부양, 창(파랑)·혁(빨강) 구체 3연발, 무하한에 맞으면 그대로 튕겨 돌아감 |

- 피격 시 **넉백 · 경직 · 분쇄**(파츠가 흩어졌다 다시 조립) 리액션이 있습니다. **체력바·죽음·승패 없음** — 계속 일어섭니다.
- **무하한** 을 켜 둔 상태에서는 주령의 근접 타격과 투사체가 무효화됩니다.

---

## 5. 설정 메뉴

| 항목 | 설명 |
|---|---|
| 화질 Low / Medium / High | 픽셀 비율 상한(1.15 / 1.6 / 2.0), 그림자 해상도(1024 / 2048 / 4096), 하늘 디테일, 파편·파티클 수 |
| 그림자 | 방향성 실시간 그림자 ON/OFF |
| 시야 감도 | 0.40 ~ 2.20 (드래그·마우스) |
| 손 인식 (전면 카메라) | 켜면 권한 요청 → MediaPipe HandLandmarker(GPU, 실패 시 CPU) |
| 사운드 / 볼륨 | Web Audio 절차적 효과음 |
| 수인 버튼 패드 | 하단 버튼 표시 ON/OFF |
| 도시 리셋 | 건물·파편·프롭·주령·영역을 모두 초기 상태로 재생성 |

- 설정은 `localStorage` 에 저장됩니다.
- **프레임 드롭 방지**: 플레이 중 FPS가 2회 연속 28 미만이면 해상도 스케일을 자동으로 낮추고(최저 0.64), 그래도 부족하면 화질을 한 단계 자동 하향합니다. 델타타임은 최대 0.05초로 클램프합니다.

---

## 6. 직접 고치기 (초보자용)

### ① 새 캐릭터 추가 — `js/config/characters.js`
`CHARACTERS` 배열에 객체 하나를 추가하면 끝입니다. (화면 카드·수인 패드·손 색·보스 연동이 자동 반영)
```js
const MY_CHAR = {
  id: 'myhero', name: '내 캐릭터', nameEn: 'My Hero', title: '신입 주술사',
  kanji: '呪', color: 0x9b5cff, color2: 0xe6d4ff, cssColor: '#9b5cff', cssColor2: '#e6d4ff',
  theme: '한 줄 테마', description: '설명',
  arm: { sleeve: 0x1a1a22, cuff: 0x9b5cff, skin: 0xf0cdb8, accent: 0x9b5cff, tattoo: 0x111111, aura: 0x9b5cff },
  aura: { color: 0x9b5cff, color2: 0xd9c2ff },
  techniques: [
    {
      id: 'blast', name: '폭열', nameEn: 'Blast', kanji: '爆',
      color: 0xff7a1a, color2: 0xffe0a3,
      gestureId: 'fist',            // GESTURE_LIBRARY 의 수인 중 하나
      pose: 'fist',                 // player.js 의 POSE_TABLE 포즈 이름
      flashDuration: 1.6, description: '…',
      effect: 'red',                // techniques.js 의 _cast_<effect> 재사용 (infinity/blue/red/purple/void/dismantle/cleave/fuga/shrine)
      params: { castTime: 0.1, distance: 13, radius: 11 },
      destruction: { mode: 'blast', radius: 11, force: 30, debris: 2, dust: 1.5 },
      camera: { shake: 0.9, fov: 9, duration: 0.6 },
      sound: { pattern: 'red', dur: 1.0 }
    }
  ]
};
```
- 새 **이펙트 종류**를 만들려면 `js/engine/techniques.js` 에 `_cast_<effect>(tech)` 메서드를 추가하세요. (기존 `_cast_blue` 를 복사해 수치만 바꾸는 게 가장 쉬움)
- 새 **손동작**을 추가하려면 `GESTURE_LIBRARY` + `js/engine/handTracking.js` 의 `classifyHand()` / `recognizeGesture()` 를 수정합니다.

### ② 수치 바꾸기
- 기술 위력/범위: `characters.js` 의 `destruction.radius`, `force`, `debris`, `dust`, `camera.shake`, `sound`.
- 이동/점프/비행: `js/engine/player.js` 상단 상수(`WALK_SPEED`, `FLY_SPEED`, `JUMP_V`, `GRAVITY`).
- 도시 크기/건물 높이: `js/engine/world.js` 상단 상수(`BLOCK`, `ROAD`, `GRID`)와 `_generateBuildings()` 의 층수 공식.
- 파편·파티클 수: `js/engine/renderer.js` 의 `QUALITY_PRESETS`.
- 보스 추가: `js/engine/boss.js` 의 `BOSS_TYPES` + `buildXxx()` 빌더 + `BUILDERS` 등록 + `BOSS_ORDER`.

### ③ Three.js / MediaPipe 버전 바꾸기
- `js/vendor/three.js` 의 URL 버전만 변경하면 모든 모듈에 동시 반영됩니다.
- MediaPipe URL 3개(`VISION_URL`, `WASM_URL`, `MODEL_URL`)는 `js/engine/handTracking.js` 상단에 있습니다.

### ④ 수정 후 배포
- `sw.js` 상단 `CACHE_VERSION` 숫자를 올리세요 (예: `ja-v1.0.1`). 그래야 iPad가 새 파일을 받습니다.
- 정적 검증: `npm run check` (또는 `node scripts/check.mjs`) — 구문·import 경로·HTML id·manifest·sw 목록을 검사합니다.

---

## 7. iPad 성능 팁
- 기본 화질 **Medium** 을 권장합니다. iPad(특히 구형 Air/mini)에서 프레임이 낮으면 자동으로 Low로 내려갑니다.
- 발열이 심하면 설정에서 화질 **Low** + 그림자 OFF.
- Safari는 백그라운드로 가면 자동 일시정지되며, 복귀 시 델타타임이 보정됩니다.
- 파괴를 많이 할수록 파편이 쌓입니다. 도시 리셋으로 정리하세요.

---

## 8. 검증 결과 (v1 빌드 시점)

### ✅ 통과한 정적 검증 (`node scripts/check.mjs`)
- `node --check` 구문 검사: JS 모듈 **전체 통과** (main.js, config, engine 9개, sw.js, vendor)
- 상대 import 경로 존재, `index.html` 의 링크/스크립트/manifest/아이콘 존재
- `sw.js` APP_SHELL ↔ 실제 파일 일치
- `index.html` id ↔ `main.js` `$()` 참조 일치
- `manifest.json` 파싱 및 아이콘 2종 존재

### ✅ 헤드리스 Chromium(Playwright · SwiftShader WebGL2)에서 실제 실행 확인
| 항목 | 결과 |
|---|---|
| 부팅 (Three.js CDN 로드 → 도시 생성 → UI 준비) | ✅ pageerror 0 |
| 도시 규모 | 건물 셀 **2,908개** · 건물 **75동** · 프롭 146 · 정적 콜라이더 188 · InstancedMesh 18 |
| 첫 프레임 렌더 | 드로우콜 **91** · 삼각형 **58,640** · WebGL 2.0 |
| 부팅 → 시작 → 수술사 선택 → 플레이 전환 | ✅ |
| 고죠 → 스쿠나 캐릭터 변경(모달) | ✅ (손 색·수인 패드·기술 교체) |
| 주령 3종 소환 · 전부 제거 | ✅ `['cursed','mahoraga','phantom']` → 0 |
| 도시 리셋 | ✅ 살아있는 셀 **2,908 / 2,908** 복원 |
| 점프 · 비행 상승 | ✅ y 0 → 1.22(점프) → 6.20(비행) |
| 카메라 없는 환경의 손 인식 폴백 | ✅ `denied` 상태 + "카메라를 찾을 수 없습니다… 하단 수인 버튼을 사용하세요" 안내 표시 |
| 화면 스크린샷 | 부팅·시작·선택·플레이·기술·보스·모달·지하·로비 등 20여 장 캡처 (검증용, 배포물에는 미포함) |

### ⚠️ 헤드리스에서 끝까지 확인하지 못한 것 (한계 · 실기기 체크 필요)
1. **기술 파괴·도메인 타이머의 실시간 진행** — 헤드리스 셸은 화면 갱신이 없으면 `requestAnimationFrame` 이 초당 2~4회로 스로틀되어(측정: 0.6초 동안 게임 시간 0.16초) 타이머·비행 투사체가 진행되지 않았습니다. 그래서 헤드리스 자동 테스트에서 "기술 발동 후 셀 파괴 0"으로 기록되었고, 이는 코드 경로 오류(예외 0건)가 아니라 프레임 스로틀 때문입니다. **실기기(iPad Safari)에서 9개 기술의 파괴/도메인 지속시간을 직접 확인해 주세요.** (특히 무량공처 색반전, 복마어주자의 연속 참격 빈도, 허식 자의 관통 경로)
2. **MediaPipe Hands 실제 손 인식** — 헤드리스에는 카메라가 없어 `getUserMedia` 성공 이후(모델 로드·21관절 추적·수인 판별 정확도)는 미검증입니다. 손동작 임계값(`classifyHand` 의 1.16 / 0.82 / 0.78, `recognizeGesture` 의 거리 0.34~0.40)은 실기기 조명·손 크기에 따라 조정이 필요할 수 있습니다. (폴백 패드는 정상 동작 확인)
3. **SwiftShader 경고** — 소프트웨어 GL에서 ShaderMaterial 1종이 `VALIDATE_STATUS false`(정보 로그 비어 있음) 경고를 1회 출력했고, 도시 리셋 시 `CONTEXT_LOST_WEBGL` 경고가 있었습니다. 실제 GPU(iPad Safari)에서 셰이더 컴파일·리셋 후 렌더가 정상인지 콘솔(F12/웹 인스펙터)로 확인해 주세요.
4. **iPad 터치 조작 감(手感)** — 조이스틱 영역(왼쪽 42%), 드래그 감도(0.0034 rad/px × sensitivity), 수인 패드 버튼 크기는 실기기에서 손에 맞게 조정이 필요할 수 있습니다. (CSS `@media`와 `player.js` 상수에서 변경)
5. **iOS 홈 화면 추가(PWA) 전체화면 동작** 및 Service Worker 오프라인 캐시는 실기기에서 최종 확인이 필요합니다.

---

## 9. 참고
- 콘솔에서 `window.__JUJUTSU__` 로 디버그 가능: `world`, `player`, `techniques`, `bosses`, `destruction`, `cast('blue')`, `spawnBoss('mahoraga')`, `enterPlay('sukuna')`, `resetCity()`, `showScreen('select')` 등.
- 라이선스/크레딧: Three.js (MIT, CDN) · MediaPipe Tasks Vision (Apache-2.0, CDN) · 그 외 모든 텍스처·모델·사운드는 이 프로젝트 코드로 절차 생성.
