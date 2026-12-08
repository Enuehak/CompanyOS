# 2단계 검증 문서 (personal/no-auth 포크)

> 범위: 1단계(25커밋) 위에 2단계 결정 11건 적용 + 검증 준비.
> 이 문서의 모든 숫자는 grep/파싱으로 확인한 것이다. 빌드·테스트·타입체크·E2E·docker build·DB 적용은 이 환경에서 실행하지 않았다 (미검증 항목 참조).

## 1. 적용된 결정 11건

| # | 결정 | 적용 위치 |
|---|---|---|
| 1 | approval-authority가 'owner'를 human caller로 인정, `asOwner()`의 `callerAuthType` 'supabase' → 'owner' | `apps/api/src/projects/lib/approval-authority.ts` (`callerAuthType !== 'owner'` 게이트), `apps/api/src/__tests__/integration-approval-expiry.test.ts`, `integration-held-call-store.test.ts`, `integration-approvals.test.ts` (삭제 없이 PAT-per-user 재작성), `integration-review-bulk-approvals.test.ts`, `apps/api/src/middleware/auth.test.ts`, `apps/api/src/__tests__/unit-preview-auth-principal.test.ts`, `approval-authority.test.ts` (owner 케이스 4건 신규) |
| 2 | ACCESS_TOKEN 게이트에서 `/v1/webhooks/*` 제외 | `apps/api/src/middleware/access-token.ts:30`, Kong `apps/cli/src/self-host/assets/supabase/volumes/api/kong.yml:66` |
| 3 | Kong 경유 Supabase 호출에 `access_token` 쿠키 배선 | `apps/api/src/shared/supabase.ts` (`getSupabase()`), `apps/api/src/projects/prompt-attachment-storage.ts` (`storage()` 별도 클라이언트에도 동일 쿠키) |
| 4 | owner 고정 ID를 `00000000-0000-0000-0000-000000000001`로 통일 | `packages/db/migrations/20261208095921000_consolidate_users_to_owner.sql` (`...0002` → `...0001`, 7곳), `apps/api/src/__tests__/integration-cli-e2e-token-isolation.test.ts` (2곳) |
| 5 | `auth.role()` 기반 RLS 정책 58건을 owner 전용으로 교체하는 신규 마이그레이션 | `packages/db/migrations/20261208103400000_replace_auth_role_policies_with_owner.sql` (294줄, 새 정책 19건, `auth.role()` 0건, 린트 754개 파일 통과) |
| 6 | 남은 1줄 작업들 | 셸 왼쪽 `<ConversationList projectId={projectId} />` (`features/manus-shell/manus-three-column-shell.tsx`), `GitHubPanel`을 세션 페이지에 마운트 (`sessions/[sessionId]/page.tsx`, `accountId={projectAccountId}`), 디바이스 인가 페이지 5개 디렉터리 삭제(18개 파일), `openUpgradeDialog` 호출처 제거 (`apps/web/src` 0건; `packages/ui` 스토어 export는 범위 밖이라 유지), SDK 카탈로그에서 삭제 라우트 21개 제거 (`packages/sdk/src/core/rest/operations.generated.ts` 932 → 911), `tests/spec/operations.generated.json`에서 동일 21개 제거 (1225 → 1204), 게이트 테스트 5개 파일 중 3개 업데이트, README 삭제 목록 "진행 중" → "확정" 이동 |
| 7 | 상류 no-docs-tree 테스트는 이 포크에서 docs/ 허용 | `tests/unit/no-docs-tree.test.ts`, `.githooks/pre-commit` (docs/ 거부 블록 삭제), `.githooks/pre-push` (docs/ 거부 블록 삭제), `AGENTS.md` ("This fork keeps a `docs/` tree") |
| 8 | GitHub 권한에 `pull_requests` 추가, SDK 테스트 3개, `dump-routes.ts` 재생성 | `apps/api/src/projects/github-app.ts` (`pull_requests: 'write'`), `packages/sdk/src/core/rest/projects-client/github.test.ts` (테스트 3개), `tests/spec/routes.generated.json` (수동 편집, count 2036 → 2042; 스크립트 실행은 node_modules 없어서 못 함) |
| 9 | `kortix self-host start`가 `--profile updater` 전달 | `apps/cli/src/commands/self-host.ts` (start 562행 + update 823행) |
| 10 | 커밋 오염(0bcca6d5 혼합, f6727995 빈 커밋) | 히스토리 그대로 유지. 기능 영향 없음. |
| 11 | Gemini 기본 모델명 카탈로그 확인 | `google/gemini-2.5-flash`가 `packages/llm-catalog/src/catalog.generated.json`에 15회 존재 확인됨. 기본값 변경 없음 (`apps/api/src/config.ts:726`). |

### 코디네이터 추가 수정 (워커 후속 지적 반영)

- `/v1/billing/webhooks/*` (Stripe/RevenueCat)도 토큰 게이트에서 제외 — 서명 검증 웹훅이라 토큰을 가질 수 없다. API 미들웨어 + Kong 게이트 양쪽 적용.
- `apps/api/src/middleware/auth-sso-sync.test.ts` 삭제 — SAML JIT sync를 JWT 경로로 테스트하던 파일로, 해당 동작은 Supabase auth 제거와 함께 삭제됐다. 파일 자체 NOTE도 삭제 결정을 요청하고 있었다. `tests/spec/end-to-end.md` SSO-3행의 죽은 인용(`middleware/auth-sso-sync.test.ts`)도 함께 제거.
- `.github/workflows/15-secret-scan.yml`을 gitleaks 액션에서 바이너리 직접 실행으로 교체 — 액션은 조직 유료 라이선스를 요구하고, 기존 `secret-scan.yml`도 바이너리 방식을 쓴다. 릴리스 아카이브는 체크섬 검증 후 실행.
- `.github/workflows/18-owner-id-consistency.yml`의 `...0002` 검사가 테스트 픽스처용 합성 ID 4개 파일에서 실패하는 문제 수정 — 해당 4개 파일을 검사에서 제외 (`inbox-order.test.ts`, `thread-select-initplan.integration.test.ts`, `browser-error-noise.test.mts`, `golden-verdicts.json`).

## 2. GitHub Actions 워크플로 20개 (`.github/workflows/01~20`)

| 파일 | 검사 내용 |
|---|---|
| `01-api-typecheck.yml` | `pnpm --filter kortix-api exec tsc --noEmit` |
| `02-web-typecheck.yml` | `pnpm --filter Kortix-Computer-Frontend exec tsc --noEmit` |
| `03-gateway-typecheck.yml` | `pnpm --filter @kortix/llm-gateway-server typecheck` (tsgo 기반) |
| `04-auth-removal-tests.yml` | 인증 제거 테스트 (`apps/api/src/__tests__/auth-removal.test.ts`) |
| `05-billing-gate-tests.yml` | 결제 게이트 항상 허용 단위 테스트 |
| `06-llm-env-fallback-tests.yml` | LLM env 폴백 단위 테스트 |
| `07-frontend-auth-tests.yml` | 프론트 인증 테스트 8개 (`bun test`) |
| `08-backend-jwt-mock-tests.yml` | 백엔드 jwt-mock 테스트 15개 (unit 9 + integration 6, 2잡 분리) |
| `09-migration-lint.yml` | `pnpm migrate:lint` + `pnpm migrate:lint:squawk` + 마이그레이션 순서 검사 |
| `10-kong-yaml.yml` | `kong.yml` YAML 파싱 + Lua 문법 검사 (`luac -p`, 없으면 경고 생략) |
| `11-compose-validate.yml` | kortix + supabase compose 3개 파일 `docker compose config -q` |
| `12-docker-build-api.yml` | API 이미지 Buildx 빌드 (push 없음, `SERVICE=apps/api`) |
| `13-docker-build-web.yml` | 호스트 웹 빌드 후 web 이미지 Buildx 빌드 (push 없음) |
| `14-docker-build-gateway.yml` | gateway 이미지 Buildx 빌드 (push 없음) |
| `15-secret-scan.yml` | gitleaks 바이너리 시크릿 스캔 (체크섬 검증 포함) |
| `16-e2e-personal.yml` | `scripts/e2e-personal.sh` 실행 (Playwright Chromium 설치 후, timeout 120분) |
| `17-docs-links.yml` | README/docs 링크 검사 (빈 링크 grep + lychee) |
| `18-owner-id-consistency.yml` | 구 owner ID 0건, 고정 owner ID 존재, `supabaseAuth` 0건, `.auth.getUser(` 0건 |
| `19-rls-migration-check.yml` | 신규 RLS 마이그레이션 존재, `auth.role()` 0건, 마이그레이션 순서 검사 |
| `20-full-test-suite.yml` | `pnpm test` 전체 (timeout 360분, 램 넉넉한 러너에서 실행) |

공통: `on` = push + pull_request(브랜치 `personal/no-auth`) + `workflow_dispatch`, `runs-on: windows-latest` (2026-12-08 전환 — 무료 계정 동시 20잡 한도에 맞춰 잡 총 20개, 워크플로당 1잡·윈도우 VPS 1대 역할), Node 22, pnpm 8.11.0, `pnpm install --frozen-lockfile` 후 자기 슬라이스만 실행. bash를 쓰는 스텝(06·07·08·09·10·15·16·17·18·19)은 `shell: bash` (Git Bash)로 고정했다. YAML 파싱 20개 전부 확인됨. 08번은 unit+integration 2잡을 1잡으로 합쳤다 (잡 수 21 → 20).

### Actions 실행에 필요한 것

1. GitHub 로그인: 2026-12-08 19:40 Google SSO로 로그인됨 (계정 Enuehak). 브라우저에서 Actions 실행이 가능하다.
2. 브랜치 푸시: `git CLI` 푸시는 별도 토큰이 필요하다. 토큰이 없으면 브라우저에서 포크를 만들고 패치를 올리거나, 토큰 발급 후 푸시한다. **토큰 값을 채팅·커밋·로그에 적지 않는다.** 원격 준비는 끝났다: `fork` 리모트 = `https://github.com/Enuehak/CompanyOS.git` (공개 포크, 기본 브랜치 `dev`, 2026-12-08 19:42 생성 확인됨, `git ls-remote fork HEAD` 응답 확인). `origin`은 상류 `kortix-ai/CompanyOS` 그대로 유지. 푸시 명령: `git push fork personal/no-auth` (토큰 필요).
3. 푸시 후: GitHub 저장소 → Actions 탭 → 워크플로 01~20이 `personal/no-auth` 브랜치 push로 자동 실행된다. 수동 실행은 각 워크플로의 "Run workflow"를 쓴다.
4. `20-full-test-suite.yml`은 램이 넉넉한 러너에서만 돌린다 (이 VM은 램 7.8GB로 부족).

## 3. OpenShift 검증 Job (`infra/openshift/verify-*.yaml`)

| 파일 | 내용 |
|---|---|
| `verify-api-job.yaml` | api 타입체크 + 인증 제거 테스트 슬라이스 |
| `verify-web-job.yaml` | web 타입체크 + 프론트 인증 테스트 슬라이스 |
| `verify-tests-job.yaml` | 마이그레이션 린트 + Kong YAML 검증 + owner ID 일관성 grep |

공통: `node:22-slim` 이미지, `restartPolicy: Never`, `backoffLimit: 1`, requests cpu 100m / memory 256Mi, 네임스페이스 `enuehak-dev`. YAML 파싱 + 내장 `sh -c` 문법 검사 통과. **적용하지 않았다** (라이브 네임스페이스 미접촉).

### 적용 명령어 (순서대로)

```bash
# 1. 포크 코드를 Job Pod에 복사한다. Job이 /work/.code-ready 마커를 최대 10분 대기한다.
oc cp ~/workspace/companyos-fork <pod>:/work -n enuehak-dev
oc exec -n enuehak-dev <pod> -- touch /work/.code-ready

# 2. Job 3개를 적용한다.
oc apply -n enuehak-dev -f infra/openshift/verify-api-job.yaml
oc apply -n enuehak-dev -f infra/openshift/verify-web-job.yaml
oc apply -n enuehak-dev -f infra/openshift/verify-tests-job.yaml

# 3. 로그를 확인한다.
oc logs -n enuehak-dev job/kortix-verify-api -f
oc logs -n enuehak-dev job/kortix-verify-web -f
oc logs -n enuehak-dev job/kortix-verify-tests -f

# 4. 정리한다.
oc delete -n enuehak-dev job/kortix-verify-api
oc delete -n enuehak-dev job/kortix-verify-web
oc delete -n enuehak-dev job/kortix-verify-tests
```

주의: CPU quota가 3/3으로 꽉 찼을 수 있다. Job이 Pending이면 quota를 먼저 확인한다. web Job의 limit은 6Gi (cold tsgo 피크 5.0GB 근거).

## 4. 확인된 숫자 (grep/파싱 기준)

- 커밋: `ea8cbad3` 위 45건 (1단계 25건 + 2단계 20건), 작업 트리 깨끗함.
- `supabaseAuth` 0건, `.auth.getUser(` 0건 (apps/packages).
- 구 owner ID `...0002`: owner 관련 경로 0건 (테스트 픽스처 4개 파일에만 합성 ID로 잔존).
- 고정 owner ID `...0001`: 62건.
- `gemini-2.5-flash` 카탈로그 존재 15회.
- RLS 새 마이그레이션: `auth.role()` 0건, 린트 754개 파일 통과.
- 워크플로 YAML 20개 파싱 통과. Job YAML 3개 파싱 + 내장 스크립트 `sh -n` 통과. `scripts/e2e-personal.sh` `bash -n` 통과.
- `operations.generated.json` 1225 → 1204 (삭제 21개 정확히 일치).
- `routes.generated.json` count 2036 → 2042.

## 5. 미검증 항목 (실행이 필요)

- 빌드·타입체크·테스트·E2E·docker build·kubectl dry-run·Kong 실동작·DB 마이그레이션 적용·실제 LLM 호출·실제 GitHub API 호출: 전부 미실행. 원인은 이 VM의 램 부족 + `node_modules` 부재 + `pnpm` 미설치. GitHub Actions(20개) 또는 OpenShift Job(3개)에서 실행해야 한다.
- `packages/sdk/src/core/rest/operations.generated.ts`에 신규 GitHub 오퍼레이션 3개(`repository_branches.create`, `repository_commits.create`, `pull_requests.create`)가 없음. `bun apps/api/scripts/operation-catalog.ts` 재생성이 필요하다 (node_modules 있는 환경에서).
- `tests/spec/routes.generated.json`은 수동 편집됨. `unit-routes-manifest.test.ts`가 스크립트 재실행과 비교하므로 node_modules 있는 환경에서 재검증이 필요하다.
- RLS: 호스티드-baseline 정책이 남아 있는 9개 테이블(`webhook_events`, `user_roles`, `threads`, `projects`, `credit_ledger`, `credit_purchases`, `storage.objects`, `agents`, `basejump.account_user`)은 이번 마이그레이션 범위 밖이다. 일부는 여전히 role-check 기반이다.
- `integration-iam-sso-sync.test.ts` (Azure SSO 디렉터리 동기화 통합 테스트)는 손대지 않았다. CI에서 통과 여부를 확인해야 한다.
- `packages/ui`의 `openUpgradeDialog` 스토어 export는 `apps/web` 밖 10여 곳에서 사용 중이라 유지됐다. 완전 제거는 별도 작업이다.
- E2E ④ 샌드박스 코드 실행은 Platinum 연동(`E2E_PLATINUM_AVAILABLE=1`)이 있어야 실행되고, ⑤ GitHub PR 생성은 GitHub App/토큰 연동(`E2E_GITHUB_PR_AVAILABLE=1`)이 있어야 실행된다. 없으면 스킵으로만 끝난다.
- `selfHostUpdate()`의 `--profile updater` 추가는 코드만 바꾼 것으로, 실제 `update` 동작은 실행으로 확인해야 한다.
