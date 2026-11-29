# 작업 규칙

## Git 계정

- 이 저장소의 commit 작성자와 push 인증은 반드시 `mora-go` 계정을 사용합니다.
- 커밋 이름은 `mora-go`, 이메일은 `18189014+mora-go@users.noreply.github.com`입니다.
- 작업 전 `git config user.name`, `git config user.email`, `gh api user --jq .login`을 확인합니다. 다른 계정이면 먼저 올바른 계정으로 설정합니다.
- 비밀키와 `.env.local`은 커밋하지 않습니다.

## Trunk Based Development

- 유일한 장기 유지 브랜치는 `main`입니다. `develop`, 릴리스 브랜치, 버전별 브랜치를 만들지 않습니다.
- 최신 `main`에서 작은 작업 브랜치를 만들고, 가능하면 하루 이내에 PR로 통합합니다. Codex 작업 브랜치에는 `codex/` 접두사를 사용합니다.
- `main`에 직접 push하지 않습니다. PR의 필수 `test` 체크가 통과하고 대화가 해결된 뒤 squash merge합니다. 병합 후 작업 브랜치를 삭제합니다.
- 큰 기능은 작은 변경으로 나누고, 미완성 동작은 기능 플래그로 숨겨 `main`을 항상 배포 가능하게 유지합니다.
- 긴급 수정도 같은 PR·검증 절차를 따릅니다. 릴리스 식별에는 브랜치 대신 `v1.0.0` 형태의 태그를 사용합니다.
- 코드를 변경하면 `npm run check`, `npm test`, `npm run build`를 실행하고 통과한 뒤 현재 작업 파일만 자동 커밋합니다. 커밋 메시지는 `feat:`, `fix:`, `test:`, `refactor:`, `docs:`, `ci:`, `chore:` 등의 Conventional Commit 접두사와 간결한 한국어 설명을 사용합니다.
- PR은 `main`을 대상으로 하며, 병합 시 Vercel이 운영 배포합니다. PR Preview는 운영 Kakao 인증 정보를 공유하지 않습니다.
