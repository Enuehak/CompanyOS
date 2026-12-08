#!/usr/bin/env bash
# E2E 검증 러너 — personal/no-auth 플로우 (준비만 완료, 실행은 코디네이터 신호 후).
#
# 실행 방법 (램 확보 후, 코디네이터 신호가 있을 때만):
#   1. 이 저장소 루트에서 실행한다:  bash scripts/e2e-personal.sh
#   2. 스크립트가 순서대로 수행한다:
#        a. 램 여유 확인 (가용 램이 부족하면 즉시 중단한다)
#        b. pnpm install
#        c. web + api 빌드
#        d. dev 서버 기동 (web 3000 / api 8008) 후 /health 확인
#        e. Playwright로 이 스펙만 실행:
#             npx playwright test -c tests/playwright.config.ts \
#               tests/e2e/specs/70-personal-no-auth.spec.ts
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
# 주의: 이 스크립트는 지금 단계에서는 실행하지 않는다. VM 램이 거의 찼다.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

MIN_FREE_MB="${E2E_MIN_FREE_MB:-2048}"

free_mb="$(free -m | awk '/^Mem:/ {print $7}')"
if [ "$free_mb" -lt "$MIN_FREE_MB" ]; then
  echo "ABORT: 가용 램 ${free_mb}MB < 필요 ${MIN_FREE_MB}MB. 램 확보 후 다시 실행한다." >&2
  exit 2
fi
echo "RAM ok: available ${free_mb}MB (required ${MIN_FREE_MB}MB)"

echo "== pnpm install =="
pnpm install

echo "== build web + api =="
pnpm --filter Kortix-Computer-Frontend build
pnpm --filter kortix-api build

echo "== start dev servers =="
pnpm dev &
DEV_PID=$!
trap 'kill $DEV_PID 2>/dev/null || true' EXIT

echo "== wait for api health =="
for _ in $(seq 1 60); do
  if curl -fsS "http://localhost:8008/v1/health" >/dev/null 2>&1; then
    break
  fi
  sleep 5
done
curl -fsS "http://localhost:8008/v1/health" >/dev/null

echo "== run personal no-auth E2E spec only =="
npx playwright test -c tests/playwright.config.ts tests/e2e/specs/70-personal-no-auth.spec.ts

echo "== done =="
