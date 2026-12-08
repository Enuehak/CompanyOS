/**
 * Auth-removal tests (single-user fork, branch personal/no-auth).
 *
 * Contract under test (worker 3's frontend change):
 * - No sign-in/sign-up routes exist: `/auth`, `/login`, `/signup`.
 * - The web middleware never sends a visitor to `/auth`.
 *
 * Route locations asserted absent (Next.js route groups in parentheses):
 * - `/auth`    -> `src/app/[locale]/(auth)/auth`, `src/app/(auth)/auth`
 * - `/signup`  -> `src/app/[locale]/(auth)/signup`
 * - `/login`   -> no user-login page (only the token-gated agent links
 *   `slack/login/[token]` and `teams/login/[token]` ever existed there,
 *   and those are not user sign-in routes).
 *
 * Middleware redirect sites asserted absent in `src/middleware.ts`:
 * - `NextResponse.redirect(new URL(`/auth...`))` (unauthenticated bounce)
 * - `user ? defaultLandingPath : '/auth'` (signed-out landing)
 * - `url.pathname = '/auth'` (auth-path rewrite)
 * - the `'/auth'`, `'/auth/signup'`, `'/signup'` public-route entries.
 *
 * Status: RED by design until worker 3 lands — this branch still has the
 * auth routes and the middleware still redirects to `/auth` (confirmed by
 * `git status`: no `apps/web` change on this branch yet). This file is the
 * test-first specification worker 3's change must satisfy.
 *
 * Run one file: `cd apps/web && bun test --isolate src/auth-removal.test.ts`
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(webRoot, 'src', 'app');

const removedRouteDirs = [
  '[locale]/(auth)/auth',
  '(auth)/auth',
  '[locale]/(auth)/signup',
  '[locale]/(auth)/login',
];

describe('auth routes are gone', () => {
  for (const dir of removedRouteDirs) {
    test(`route dir src/app/${dir} does not exist`, () => {
      expect(existsSync(join(appDir, dir))).toBe(false);
    });
  }
});

describe('middleware never sends anyone to /auth', () => {
  const src = readFileSync(join(webRoot, 'src', 'middleware.ts'), 'utf8');

  test('no redirect to the /auth page', () => {
    expect(src).not.toMatch(/new URL\(`\/auth/);
  });

  test('no signed-out landing on /auth', () => {
    expect(src).not.toMatch(/: '\/auth'/);
  });

  test('no pathname rewrite to /auth', () => {
    expect(src).not.toMatch(/\.pathname = '\/auth'/);
  });

  test('no /auth or /signup entry in the public-routes list', () => {
    expect(src).not.toMatch(/^\s*'\/(auth|signup)(\/[^']*)?',$/m);
  });
});
