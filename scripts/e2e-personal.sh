#!/usr/bin/env bash
# E2E 검증 러너 — personal/no-auth 플로우 (준비만 완료, 실행은 코디네이터 신호 후).
#
# 실행 방법 (램 확보 후, 코디네이터 신호가 있을 때만):
#   1. 이 저장소 루트에서 실행한다:  bash scripts/e2e-personal.sh
#   2. 스크립트가 순서대로 수행한다:
#        a. 램 여유 확인 (가용 램이 부족하면 즉시 중단한다)
#        b. pnpm install
#        c. web 빌드 + api·게이트웨이 타입체크
#           (api·게이트웨이는 build 스크립트가 없다. bun이 소스에서 직접
#           실행한다. 그래서 빌드 대신 typecheck로 검증한다.)
#        d. dev 서버 기동 (web 3000 / api 8008 / 게이트웨이) 후
#           api /v1/health와 web 루트 응답 확인
#        e. Playwright로 이 스펙만 실행:
#             npx playwright test -c tests/playwright.config.ts \
#               tests/e2e/specs/70-personal-no-auth.spec.ts
#           스펙이 커버한다: ① 로그인 없이 앱 열림, ② /auth 리다이렉트,
#           ③ 채팅 전송, ④ 샌드박스 코드 실행, ⑤ GitHub PR 생성 화면.
#           ④⑤는 아래 환경변수가 1일 때만 실행되고, 아니면 스킵된다.
#        f. dev 서버 종료, 결과 요약 출력
#   3. 선택 실행 (환경변수로만 제어, 값은 여기에 적지 않는다):
#        E2E_PLATINUM_AVAILABLE=1   — ④ 샌드박스 코드 실행을 실행한다
#                                      (미설정 시 "외부 연동 필요"로 스킵)
#        E2E_GITHUB_PR_AVAILABLE=1   — ⑤ GitHub PR 생성을 실행한다
#                                      (미설정 시 "외부 연동 필요"로 스킵)
#        E2E_BASE_URL               — 웹 기준 URL (기본값: http://localhost:3000)
#        E2E_API_URL                — API 기준 URL (기본값: http://localhost:8008/v1)
#        E2E_MIN_FREE_MB            — 실행에 필요한 최소 가용 램(MB, 기본값: 2048)
#
# 필요한 비밀값은 이름만 여기에 적는다. 값은 절대 이 파일에 적지 않는다.
# 필요한 경우, 각 비밀값이 들어 있는 환경변수 이름:
#   - LLM 게이트웨이 키: 환경변수 이름은 apps/api/.env 및 .env.local 참조
#   - Platinum 샌드박스 키: PLATINUM_API_KEY (apps/api/.env 참조)
#   - GitHub 연동: GitHub App 설치 또는 GitHub 토큰 (연동 방식은 실행 전 확정)
#
# CI 동작: 정적 단계(a–c)는 항상 실행한다. dev 서버 기동(d)부터는
# dev 스택 전제조건(docker, supabase CLI, bun, 터널, DB 설정)이 갖춰질
# 때만 실행하고, 없으면 "SKIP"을 출력하고 종료 코드 0으로 끝낸다.
# 전제조건이 다른 경로로 갖춰졌으면(예: Armor 로그인, 클라우드 DB)
# E2E_RUN_SERVERS=1 로 게이트를 우회한다.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

MIN_FREE_MB="${E2E_MIN_FREE_MB:-2048}"

# RAM 게이트는 Linux 전용이다. `free`가 없는 OS(예: Windows Git Bash)
# 에서는 게이트를 건너뛴다 — 없는 명령을 호출하면 set -euo pipefail
# 때문에 스크립트 전체가 즉시 종료되기 때문이다.
if command -v free >/dev/null 2>&1; then
  free_mb="$(free -m | awk '/^Mem:/ {print $7}')"
  if [ "$free_mb" -lt "$MIN_FREE_MB" ]; then
    echo "ABORT: 가용 램 ${free_mb}MB < 필요 ${MIN_FREE_MB}MB. 램 확보 후 다시 실행한다." >&2
    exit 2
  fi
  echo "RAM ok: available ${free_mb}MB (required ${MIN_FREE_MB}MB)"
else
  echo "RAM check skipped: 'free' is not available on this OS (RAM gate is Linux-only)."
fi

echo "== pnpm install =="
pnpm install

echo "== build web =="
# The web build validates its runtime env at import time (`src/lib/env-schema.ts`),
# and a prerendered route (`/llms-full.txt`) fails the WHOLE build without
# SUPABASE_URL and BACKEND_URL. The artifact build (21-build-web-artifact.yml)
# exports the same placeholders; this script has to as well, or the static
# stage fails before it proves anything about the app.
export NEXT_PUBLIC_BACKEND_URL="${NEXT_PUBLIC_BACKEND_URL:-http://localhost:8008/v1}"
export BACKEND_URL="${BACKEND_URL:-http://localhost:8008/v1}"
export NEXT_PUBLIC_SUPABASE_URL="${NEXT_PUBLIC_SUPABASE_URL:-https://placeholder.supabase.co}"
export SUPABASE_URL="${SUPABASE_URL:-https://placeholder.supabase.co}"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="${NEXT_PUBLIC_SUPABASE_ANON_KEY:-local-build-placeholder-anon-key}"
export SUPABASE_ANON_KEY="${SUPABASE_ANON_KEY:-local-build-placeholder-anon-key}"
export NEXT_PUBLIC_APP_URL="${NEXT_PUBLIC_APP_URL:-http://localhost:3000}"
export NEXT_PUBLIC_URL="${NEXT_PUBLIC_URL:-http://localhost:3000}"
export NEXT_PUBLIC_BILLING_ENABLED="${NEXT_PUBLIC_BILLING_ENABLED:-false}"
pnpm --filter Kortix-Computer-Frontend build

echo "== typecheck api + gateway =="
# api(kortix-api)와 게이트웨이(@kortix/llm-gateway-server,
# @kortix/llm-gateway)에는 build 스크립트가 없다. bun이 소스를 직접
# 실행하므로, 빌드 대신 타입체크로 검증한다. build를 호출하면
# "No script named build"로 실패한다.
pnpm --filter kortix-api typecheck
pnpm --filter @kortix/llm-gateway-server typecheck
pnpm --filter @kortix/llm-gateway typecheck

echo "== dev-stack prerequisites =="
# dev 서버 기동에는 로컬 스택이 필요하다. 전제조건이 없으면 서버 기동과
# Playwright 실행을 스킵하고 0으로 종료한다 — 위의 정적 단계가 이미
# 검증한 것을 무효화하지 않는다. E2E_RUN_SERVERS=1 이면 게이트를 우회한다
# (전제조건을 다른 경로로 갖췄을 때: Armor 로그인, 클라우드 DB 등).
missing=()
for tool in docker supabase bun; do
  command -v "$tool" >/dev/null 2>&1 || missing+=("$tool")
done
if [ "${KORTIX_DEV_TUNNEL:-auto}" != "0" ] && ! command -v cloudflared >/dev/null 2>&1; then
  missing+=("cloudflared (or set KORTIX_DEV_TUNNEL=0)")
fi
if [ -z "${DOTENV_PRIVATE_KEY:-}" ] && [ ! -f "$ROOT_DIR/apps/api/.env.keys" ] && [ ! -f "$ROOT_DIR/apps/api/.env.local" ]; then
  missing+=("database config (DOTENV_PRIVATE_KEY, apps/api/.env.keys, or apps/api/.env.local)")
fi
if [ "${#missing[@]}" -gt 0 ] && [ "${E2E_RUN_SERVERS:-0}" != "1" ]; then
  echo "SKIP: dev servers + Playwright spec need a provisioned stack."
  echo "SKIP: missing: ${missing[*]}"
  echo "SKIP: step 4 (sandbox exec) and step 5 (GitHub PR) were skipped, not verified."
  echo "Static checks above (pnpm install, web build, api/gateway typecheck) passed."
  echo "To run the full E2E, provision the stack and set E2E_RUN_SERVERS=1."
  exit 0
fi

echo "== start dev servers =="
pnpm dev &
DEV_PID=$!
trap 'kill $DEV_PID 2>/dev/null || true' EXIT

# dev-local.sh가 web + api + LLM 게이트웨이를 함께 띄운다.
API_BASE_URL="${E2E_API_URL:-http://localhost:8008/v1}"
WEB_BASE_URL="${E2E_BASE_URL:-http://localhost:3000}"

echo "== wait for api health =="
for _ in $(seq 1 60); do
  if curl -fsS "${API_BASE_URL}/health" >/dev/null 2>&1; then
    break
  fi
  sleep 5
done
curl -fsS "${API_BASE_URL}/health" >/dev/null

echo "== wait for web =="
for _ in $(seq 1 60); do
  if curl -fsS "${WEB_BASE_URL}/" >/dev/null 2>&1; then
    break
  fi
  sleep 5
done
curl -fsS "${WEB_BASE_URL}/" >/dev/null

echo "== gated steps =="
if [ "${E2E_PLATINUM_AVAILABLE:-0}" = "1" ]; then
  echo "step 4 (sandbox exec): ENABLED"
else
  echo "step 4 (sandbox exec): SKIPPED (E2E_PLATINUM_AVAILABLE != 1)"
fi
if [ "${E2E_GITHUB_PR_AVAILABLE:-0}" = "1" ]; then
  echo "step 5 (GitHub PR): ENABLED"
else
  echo "step 5 (GitHub PR): SKIPPED (E2E_GITHUB_PR_AVAILABLE != 1)"
fi

echo "== run personal no-auth E2E spec only =="
npx playwright test -c tests/playwright.config.ts tests/e2e/specs/70-personal-no-auth.spec.ts

echo "== done =="
if [ "${E2E_PLATINUM_AVAILABLE:-0}" != "1" ]; then
  echo "NOTE: step 4 (sandbox exec) was skipped, not verified."
fi
if [ "${E2E_GITHUB_PR_AVAILABLE:-0}" != "1" ]; then
  echo "NOTE: step 5 (GitHub PR) was skipped, not verified."
fi
