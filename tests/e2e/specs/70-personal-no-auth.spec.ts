/**
 * 70 — Personal no-auth E2E (prep only, NOT yet executed).
 *
 * 완료 기준: "로그인 화면 없이 앱이 열리고, 채팅 → 샌드박스에서 코드 실행 →
 * GitHub PR 생성까지 한 번에 동작".
 *
 * 실행 전제 (코디네이터 신호 후, 램 확보된 상태에서만):
 *   pnpm install → web + api 빌드 → dev 서버 기동 → 이 스펙만 실행
 *   npx playwright test -c tests/playwright.config.ts tests/e2e/specs/70-personal-no-auth.spec.ts
 *   (자세한 순서는 scripts/e2e-personal.sh 헤더 주석 참조)
 *
 * 이 스펙은 기존 인증 헬퍼(tests/e2e/helpers/session-auth.ts)를 쓰지 않는다.
 * no-auth 포크에서는 세션 설치 없이 바로 앱이 열려야 하기 때문이다.
 *
 * 스킵 조건:
 *   ④ 샌드박스 코드 실행 — Platinum 연동 필요. E2E_PLATINUM_AVAILABLE=1 일
 *      때만 실행하고, 아니면 "외부 연동 필요"로 스킵한다.
 *   ⑤ GitHub PR 생성 — GitHub App 설치 또는 GitHub 토큰 연동 필요.
 *      E2E_GITHUB_PR_AVAILABLE=1 일 때만 실행하고, 아니면 "외부 연동 필요"로
 *      스킵한다. (참고: 정적 확인 기준, API에 PR 생성 전용 엔드포인트는
 *      찾지 못했다. 런타임에 실제 PR 생성 경로를 먼저 확정해야 한다.)
 */
import { expect, test } from '@playwright/test';

const platinumAvailable = process.env.E2E_PLATINUM_AVAILABLE === '1';
const githubPrAvailable = process.env.E2E_GITHUB_PR_AVAILABLE === '1';

/** 로그인 화면의 흔적: 비밀번호 입력란, "Sign in" 제출 버튼, /auth 체류. */
const signInTraces = [
  'input[type="password"]',
  'text=Sign in to Kortix',
  'text=Continue with Google',
];

test.describe('70 — personal no-auth flow', () => {
  test('① 앱이 로그인 화면 없이 열린다', async ({ page }) => {
    await page.goto('/');
    // 통과 조건: 메인 화면(워크스페이스 목록/프로젝트 홈/채팅)이 보이고,
    // 비밀번호 입력란이 없으며, URL이 /auth로 가지 않는다.
    await expect(page).not.toHaveURL(/\/auth/, { timeout: 30_000 });
    for (const trace of signInTraces) {
      await expect(page.locator(trace)).toHaveCount(0);
    }
    await expect(
      page.locator('[data-testid="workspace-list"], [data-testid="project-home"], main'),
    ).toBeVisible({ timeout: 30_000 });
  });

  test('② /auth·/login 접근 시 메인으로 간다', async ({ page }) => {
    // 통과 조건: /auth에 가도 로그인 폼이 아니라 메인(/ 또는 /workspaces)으로
    // 리다이렉트되거나, 메인 화면이 렌더링된다. 비밀번호 입력란이 없어야 한다.
    // 주의: /login 라우트는 정적 확인 기준 앱 라우터에 존재하지 않는다
    // (page.tsx 없음). /login은 404/not-found로 떨어질 수 있어, 그 경우
    // "로그인 폼이 없음"만 확인하고 리다이렉트 기대는 적용하지 않는다.
    await page.goto('/auth');
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(page).not.toHaveURL(/\/auth\/callback/, { timeout: 30_000 });

    await page.goto('/login');
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
  });

  test('③ 채팅 메시지를 전송할 수 있다', async ({ page }) => {
    await page.goto('/');
    // 통과 조건: 컴포저(contenteditable 또는 textarea)에 텍스트를 입력하고
    // 전송하면, 전송한 텍스트가 화면(대화 기록)에 나타난다.
    const composer = page.locator('[contenteditable="true"], textarea').last();
    await expect(composer).toBeVisible({ timeout: 30_000 });
    await composer.fill('E2E no-auth probe: hello');
    await page.keyboard.press('Enter');
    await expect(page.getByText('E2E no-auth probe: hello')).toBeVisible({
      timeout: 60_000,
    });
  });

  test('④ 샌드박스에서 코드가 실행된다', async ({ page }) => {
    test.skip(
      !platinumAvailable,
      '외부 연동 필요: Platinum 샌드박스 연동이 없으면 스킵 (E2E_PLATINUM_AVAILABLE=1 로 활성화)',
    );
    await page.goto('/');
    // 통과 조건: 에이전트에게 코드 실행을 요청하면(예: "1+1을 계산해줘"),
    // 샌드박스 실행 결과가 대화에 나타난다 (출력 "2" 포함).
    const composer = page.locator('[contenteditable="true"], textarea').last();
    await expect(composer).toBeVisible({ timeout: 30_000 });
    await composer.fill('Run this in the sandbox and show the output: print(1+1)');
    await page.keyboard.press('Enter');
    await expect(page.getByText('2')).toBeVisible({ timeout: 180_000 });
  });

  test('⑤ GitHub PR 생성 화면이 열린다', async ({ page }) => {
    test.skip(
      !githubPrAvailable,
      '외부 연동 필요: GitHub App/토큰 연동이 없으면 스킵 (E2E_GITHUB_PR_AVAILABLE=1 로 활성화)',
    );
    await page.goto('/');
    // 통과 조건: PR 생성 진입점(버튼/메뉴)이 보이고, 열면 PR 생성 화면
    // (제목·브랜치 입력 또는 GitHub PR URL)이 나타난다.
    // 주의: 정적 확인 기준 PR 생성 전용 API/라우트는 미확정이다. 실행 전에
    // 실제 진입점 셀렉터를 이 테스트에 반영해야 한다.
    const prEntry = page.getByRole('button', { name: /create pull request|open PR|pull request/i });
    await expect(prEntry.first()).toBeVisible({ timeout: 30_000 });
    await prEntry.first().click();
    await expect(page.getByText(/pull request/i)).toBeVisible({ timeout: 30_000 });
  });
});
