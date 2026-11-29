# api-auth

Mora의 독립 Kakao OAuth 2.0 로그인 API. Node.js 22와 Vercel Functions로 실행하며 외부 런타임 의존성이 없습니다.

운영 주소: https://api-auth-rose.vercel.app

Kakao 앱 ID: `1671006`. 운영 Redirect URI: `https://api-auth-rose.vercel.app/api/auth/callback/kakao`.

## 로컬 실행

```sh
cp .env.example .env.local
# 환경변수 설정 후
npm install
npm run dev
```

Kakao Developers의 REST API 키, Client secret을 설정하고 `http://localhost:4203/api/auth/callback/kakao`를 Redirect URI로 등록합니다. 운영 환경에서는 `APP_URL`을 실제 HTTPS 도메인으로 지정하고 해당 도메인의 동일 경로를 등록합니다.

## API

| 메서드 | 경로 | 동작 |
| --- | --- | --- |
| GET | `/` | 로그인 및 세션 확인 화면 |
| GET | `/api/health` | 설정 준비 상태. 미설정 시 503 |
| GET | `/api/auth/kakao` | Kakao 로그인 시작 |
| GET | `/api/auth/callback/kakao` | 인가 코드 교환 및 세션 생성 |
| GET | `/api/auth/session` | `{ user, expiresAt }`, 비로그인 시 둘 다 null |
| POST | `/api/auth/logout` | 현재 브라우저 세션 삭제, 동일 Origin 필수 |

OAuth state는 10분, 로그인 세션은 24시간 유효합니다. 세션은 AES-256-GCM으로 암호화하고 운영 쿠키에 `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`를 적용합니다. Kakao access token/refresh token은 저장하거나 클라이언트로 전달하지 않습니다. 닉네임 동의가 없으면 기본 이름을 사용합니다. 이메일 등 추가 개인정보는 요청하지 않습니다.

이 버전은 api-auth 호스트 자체의 로그인을 제공합니다. 다른 Vercel 도메인에 쿠키를 공유하지 않으며 `web-board`, `web-english`의 기존 인증을 변경하지 않습니다. 다른 서비스의 SSO 연동에는 별도 클라이언트 등록 및 코드 교환 설계가 필요합니다. 로그아웃은 로컬 세션만 삭제하며 Kakao 계정 전체를 로그아웃하거나 연결을 해제하지 않습니다. 서버 DB를 사용하지 않아 개별 세션 강제 폐기는 지원하지 않으며 `SESSION_SECRET` 교체 시 모든 세션이 만료됩니다.

## 검증 및 배포

### 브랜치 전략

Trunk Based Development를 사용합니다. 개발 통합은 `main`에서만 수행하며 항상 배포 가능한 상태로 유지합니다. 최종 보관 브랜치는 `main`과 사용자 지정 릴리스 스냅샷 `1.0.1` 두 개입니다. `1.0.1`에서는 별도로 개발하지 않습니다.

1. 최신 `main`에서 작은 작업 브랜치를 생성합니다. Codex 작업은 `codex/<작업명>`을 사용합니다.
2. 작은 변경을 작성하고 가능하면 하루 이내에 `main` 대상 PR을 엽니다. 큰 기능은 작은 PR과 기능 플래그로 나눕니다.
3. 필수 CI `test` 체크 통과, 최신 `main` 반영, PR 대화 해결 후 squash merge합니다. 별도 승인 인원은 강제하지 않아 단독 개발도 가능합니다.
4. 병합한 작업 브랜치는 자동 삭제되며, `main` 변경은 Vercel 운영 배포로 이어집니다.

`main` 직접 push, 강제 push, 삭제는 차단합니다. 관리자도 동일한 보호 규칙을 따릅니다. `develop`, `release/*`, 추가 버전 브랜치는 만들지 않습니다. 긴급 수정도 동일한 PR·CI 절차를 따르며 작업이 끝나면 임시 브랜치를 삭제해 `main`, `1.0.1`만 남깁니다.

커밋 작성자와 push 계정은 `mora-go`를 사용합니다. 상세 작업 지침은 [AGENTS.md](AGENTS.md)를 확인하세요.

### 검증 명령

```sh
npm run check
npm test
npm run build
```

GitHub 저장소를 Vercel 프로젝트에 연결하고 `.env.example`의 네 환경변수를 Production에 등록합니다. 비밀값은 Git에 커밋하지 않습니다.

`public/`은 Vercel의 Other 프리셋에 필요한 출력 디렉터리입니다. 모든 실제 요청은 `vercel.json`의 rewrite를 통해 `api/index.js` 함수가 처리합니다.

참고: [Kakao REST API](https://developers.kakao.com/docs/ko/kakaologin/rest-api), [Vercel Node.js Functions](https://vercel.com/docs/functions/runtimes/node-js).
