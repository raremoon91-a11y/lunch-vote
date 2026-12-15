# 🍚 점심투표 (lunch-vote) + 오늘의 점심 멘트 · 카카오톡 공유

회사 동료들이 오늘의 점심 메뉴를 투표하는 React + Vite SPA입니다.
백엔드는 Supabase(`favorites`, `votes`)를 사용합니다.

## 기존 스택 분석 요약

| 영역 | 현재 구성 |
|---|---|
| 프론트엔드 | Vite + React 19, 라우터 없음 (`src/App.jsx` 단일 화면, `view: vote/admin` 상태 전환) |
| 데이터/백엔드 | Supabase JS 클라이언트 (`src/supabase.js`) — `favorites`, `votes` 테이블 + Realtime 구독 |
| 지도 | Kakao Maps SDK를 `App.jsx`에서 동적 로드 (`VITE_KAKAO_MAP_KEY`) |
| 스타일 | `App.css` + 인라인 스타일 혼용 |

## 추가된 기능: 오늘의 점심 멘트 생성 + 카카오톡 투표 카드 공유

```
[투표 화면]
  ├─ TodayMessageBanner        오늘 확정된 멘트 배너 (src/components/TodayMessageBanner.jsx)
  ├─ 헤더 ✨ 점심멘트 생성 버튼  (🍱 패스할게요 바로 왼쪽)
  └─ LunchMessagePanel (모달)  생성/다시 뽑기 · 미리보기·편집 · 소스 배지 · 2가지 공유 버튼
                                  (src/components/LunchMessagePanel.jsx)
        │  POST /api/lunch-message (서버에서만 Gemini 호출, 키 비노출)
        ▼
  Gemini (Structured Output: cardTitle/cardSummary/fullMessage/storyTopic)
        │
        └─ 공유 시 lunch_messages 테이블에 upsert ─▶ 배너 노출 + 최근 5일 소재 중복 방지

[클라이언트] Kakao.Share.sendDefault (공식 JS SDK v2) 피드 카드
```

### 백엔드 라우팅 (키 보호)

`GEMINI_API_KEY`는 프론트 번들에 절대 포함되지 않으며, 실행 환경에 따라 아래 중 하나로 호출합니다.

프론트엔드는 개발·운영 모두 동일 도메인의 `POST /api/lunch-message`를 호출합니다.

1. **운영 (Vercel, 기본)**: `api/lunch-message.mjs` Serverless Function이
   `server/lunch-message.mjs`의 생성 로직을 실행합니다. `GEMINI_API_KEY`는
   Vercel 프로젝트 환경변수(Production)로 등록하며 `process.env`에서만 읽습니다.
2. **로컬 개발**: Vite 플러그인이 dev/preview 서버에 같은 경로의 미들웨어를 붙입니다.
   `vite.config.js` → `server/lunch-message.mjs`. `npm run dev`만으로 테스트 가능합니다.
3. **대안 (독립 Node 서버)**: `npm run server` (`server/index.mjs`, 포트 8787).
   `.env.local`에 `VITE_LUNCH_MESSAGE_API_URL=http://localhost:8787/api/lunch-message`를 설정하면 이 서버를 호출합니다.

공통 로직(Node 버전): `@google/genai`, `temperature: 0.9`,
`responseMimeType: 'application/json'` + `responseSchema`(Structured Output).
기본 모델은 `gemini-3.5-flash-lite`를 직접 사용합니다(`GEMINI_MODEL` 환경변수로 변경 가능).
환경변수로 지정한 모델이 사용 불가능한 경우 기본 모델로 1회 자동 재시도합니다.

**투표 공정성 (중립 멘트)**: 상호명·지점명·브랜드명은 Gemini 프롬프트에 절대 넣지 않습니다.
프론트는 카카오 카테고리의 일반 음식 갈래(예: 일식, 한식)만 `foodCategories`로 보내고,
상호명(`forbiddenNames`)은 서버 후처리 필터 전용으로만 전달해 생성 결과에 섞이면 중립 표현으로 치환합니다.
시스템 프롬프트 최우선 규칙으로 특정 가게·후보 메뉴 추천과 투표 유도를 금지합니다.

API 오류/키 미설정 시에도 500 대신 상호명 없는 완결형 중립 Fallback 멘트 7종 중 무작위 하나를
(`source: 'fallback'`, `fallbackReason` 포함) 200으로 반환해 공유가 막히지 않습니다.
화면 배지로 `Gemini 실시간 생성` / `기본 멘트 (Fallback)` + 사유를 표시합니다.

### 프론트엔드 카카오 공유

- 공식 스크립트 `https://t1.kakaocdn.net/kakao_js_sdk/2.7.4/kakao.min.js`를 `index.html`에 로드하고,
  `src/lib/kakaoShare.js`가 없으면 동적 로드 + `!Kakao.isInitialized()` 중복 초기화 방지를 처리합니다.
- `VITE_KAKAO_JAVASCRIPT_KEY`로 초기화합니다. (카카오 개발자 콘솔에서 플랫폼 Web 도메인 등록 필요)
- `Kakao.Share.sendDefault` 피드 카드: `content.title=cardTitle(30자)`, `description=cardSummary(65자)`,
  `imageUrl`은 localhost에서도 스크랩 가능한 외부 `https` 기본 이미지(`VITE_SHARE_IMAGE_URL`로 교체 가능),
  `content.link`와 `[점심 투표하러 가기]` 버튼 모두 현재 투표 페이지 URL로 연결합니다.
- 버튼 2종:
  - 💬 **멘트 복사 + 카톡 투표카드 공유** — `fullMessage`를 클립보드에 복사하고 토스트
    ("멘트가 복사되었습니다! 카드 전송 후 단톡방에 붙여넣어 주세요")를 띄운 뒤 카드 공유창을 엽니다.
  - 🃏 **투표 카드만 바로 공유** — 복사 없이 카드만 공유합니다.

### 오늘의 점심 한마디 배너

공유한 멘트는 `lunch_messages` 테이블에 날짜(KST)별로 upsert되고, 카톡 카드 버튼을 눌러
투표 화면에 들어온 동료에게 상단 배너로 노출됩니다. Realtime 채널로 다른 사람의 공유도 즉시 반영됩니다.

## 설치 및 환경변수

```bash
npm install
```

`.env.example`을 복사해 `.env.local`를 만듭니다.

```bash
cp .env.example .env.local
```

| 변수 | 설명 |
|---|---|
| `GEMINI_API_KEY` | **서버 전용.** Gemini API 키 (브라우저 노출 금지). 로컬은 `.env.local`, 운영은 Vercel 환경변수(Production) |
| `GEMINI_MODEL` | (선택) 기본 `gemini-3.5-flash-lite`. 지정한 모델이 사용 불가하면 기본 모델로 자동 재시도 |
| `VITE_KAKAO_MAP_KEY` | 기존 Kakao Maps SDK 키 |
| `VITE_KAKAO_JAVASCRIPT_KEY` | Kakao.Share용 JavaScript 키 (`VITE_KAKAO_JS_KEY`도 허용) |
| `VITE_SHARE_IMAGE_URL` | (선택) 카카오 카드 이미지 https URL. 비우면 기본 Unsplash 음식 이미지 |
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` | 기존 Supabase 설정 |
| `VITE_LUNCH_MESSAGE_API_URL` | (선택) 독립 Node 서버 사용 시 멘트 API 주소 |

## DB 마이그레이션 (1회)

Supabase 대시보드 **SQL Editor**에서 `supabase/migrations/20261215000000_create_lunch_messages.sql`을 실행하거나,

```bash
supabase db push
```

테이블이 없으면 배너/저장은 조용히 실패하고(콘솔 경고), 멘트 생성·카카오 공유 자체는 계속 동작합니다.

## 로컬 테스트 순서

1. `.env.local`에 `GEMINI_API_KEY`(https://aistudio.google.com/apikey 발급)와
   `VITE_KAKAO_JAVASCRIPT_KEY`를 채웁니다. 키가 없어도 Fallback 멘트로 흐름을 확인할 수 있습니다.
2. 카카오 개발자 콘솔 > 앱 > 플랫폼 > Web에 `http://localhost:5173`을 등록합니다.
   (미등록 시 카카오 공유창에서 도메인 오류 팝업이 뜹니다)
3. 위 마이그레이션 SQL을 Supabase에 실행합니다.
4. `npm run dev` 실행 후 투표 화면 상단 **✨ 점심멘트 생성** 버튼(패스할게요 왼쪽)을 눌러 모달을 열고
   **✨ 오늘의 점심 멘트 생성 / 다시 뽑기**로 제목/요약/본문과 소스 배지(`Gemini 실시간 생성` /
   `기본 멘트 (Fallback)`+사유)가 채워지는지 확인합니다 (30자/65자 카운터, 본문 직접 수정 가능).
   ✕ 버튼·배경 클릭·Escape 키로 투표 화면으로 돌아갑니다.
5. **💬 멘트 복사 + 카톡 투표카드 공유** 클릭 → 토스트 확인 + 클립보드에 본문이 복사됐는지,
   카카오톡 공유창(피드 카드 미리보기: 제목/설명/이미지/버튼)이 올바르게 뜨는지 확인합니다.
6. 다른 브라우저/시크릿 창에서 투표 화면을 새로고침 → 상단에 **💬 오늘의 점심 한마디** 배너가 보이는지 확인합니다.
7. API만 단독 점검하려면 (키 미설정 시 Fallback JSON이 오는지):

   ```powershell
   curl -X POST http://localhost:5173/api/lunch-message -H "Content-Type: application/json" `
     -d '{"foodCategories":["일식","한식"],"forbiddenNames":["예시상호명 강남점"],"date":"2026-12-15","weekday":"월요일","voteUrl":"http://localhost:5173/"}'
   ```

## 운영 배포

### 방법 A (기본): Vercel 단일 배포

프론트엔드(`dist` 빌드)와 `api/lunch-message.mjs` Serverless Function이 한 번에 배포됩니다.
별도 백엔드 배포 과정이 없습니다.

1. Vercel 프로젝트 설정에서 환경변수를 등록합니다.
   - `GEMINI_API_KEY` (서버 전용, `VITE_` 접두사 없이)
   - 기존 프론트 변수들(`VITE_KAKAO_MAP_KEY`, `VITE_KAKAO_JAVASCRIPT_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`)도 함께 등록
2. `vercel.json`의 rewrite는 `/api/` 경로를 `index.html`로 덮지 않도록 제외하고,
   나머지 경로만 SPA fallback으로 보냅니다.
3. 배포 후 멘트 생성 시 브라우저가 동일 도메인의 `POST /api/lunch-message`를 호출합니다.

```bash
# Vercel CLI로 배포할 때
vercel --prod
```

### 방법 B: 독립 Node 서버

```bash
npm run server   # .env.local의 GEMINI_API_KEY 사용, :8787
```

프론트 환경변수에 `VITE_LUNCH_MESSAGE_API_URL=https://<서버주소>/api/lunch-message`를 설정한 뒤 빌드합니다.

## 검증 명령

```bash
npm run lint
npm run build
```

## 문제 해결

- **카카오 공유창이 안 열림/도메인 오류**: 콘솔 Web 플랫폼에 현재 도메인(`localhost:5173`, 운영 도메인)을 등록했는지,
  `VITE_KAKAO_JAVASCRIPT_KEY`가 JavaScript 키인지(REST 키 아님) 확인하세요.
- **멘트가 항상 기본값**: `source: 'fallback'`이면 서버에 `GEMINI_API_KEY`가 없는 것입니다.
  로컬은 `.env.local` 재시작(`npm run dev` 재실행), 운영(Vercel)은 프로젝트 환경변수(Production)
  등록 여부와 재배포 여부를 확인하세요. `fallbackReason`에 구체적인 실패 사유가 표시됩니다.
- **배너가 안 보임**: `lunch_messages` 마이그레이션 적용 여부와 Supabase 콘솔에서 행이 쌓였는지 확인하세요.
