/**
 * Auth-removal tests (single-user fork, branch personal/no-auth).
 *
 * Contract under test:
 * - The owner principal is fixed: `getOwnerPrincipal()` returns the owner id
 *   `00000000-0000-0000-0000-000000000001` with `authType: 'owner'`, with no
 *   JWT, session, or credential input of any kind.
 * - The optional `ACCESS_TOKEN` gate (`middleware/access-token.ts`):
 *   empty/unset token means local-only mode and every request passes;
 *   a set token passes only a matching Bearer token or `access_token`
 *   cookie, and anything else gets 401.
 *
 * Worker 2's implementation files (confirmed present on this branch):
 * - `apps/api/src/shared/owner.ts` (`OWNER_USER_ID`, `getOwnerPrincipal`)
 * - `apps/api/src/middleware/access-token.ts` (`accessTokenGate`)
 * - `apps/api/src/middleware/auth-principal.ts` (`ownerPrincipal`, a thin
 *   setter over `getOwnerPrincipal()`; its import chain pulls in the
 *   workspace/sso/sentry modules, so this file tests the pure principal
 *   plus the gate and leaves `ownerPrincipal` itself to the existing
 *   middleware characterization tests).
 *
 * Run one file: `pnpm --filter kortix-api test src/__tests__/auth-removal.test.ts`
 * (hermetic: `bun test --isolate --env-file=scripts/test.env <file>`).
 * Tokens below are fake values (`test-token`); never a real secret.
 */
import { describe, expect, mock, test } from 'bun:test';
import { Hono } from 'hono';

/** The owner id every unauthenticated request acts as. */
const OWNER_USER_ID = '00000000-0000-0000-0000-000000000001';

/**
 * Mutable stand-in for `config`: the gate reads `config.ACCESS_TOKEN` on
 * every request, so tests flip it between local-only mode (`''`) and
 * token mode (`'test-token'`) without re-importing the module.
 */
const testConfig: { ACCESS_TOKEN?: string } = { ACCESS_TOKEN: '' };

mock.module('../config', () => ({ config: testConfig }));

const { OWNER_USER_ID: OWNER_ID, getOwnerPrincipal } = await import('../shared/owner');
const { accessTokenGate } = await import('../middleware/access-token');

function gateApp() {
  const app = new Hono();
  app.use(accessTokenGate);
  app.get('/v1/ping', (c) => c.json({ ok: true }));
  return app;
}

describe('owner principal (no JWT)', () => {
  test('OWNER_USER_ID is the fixed contract id', () => {
    expect(OWNER_ID).toBe(OWNER_USER_ID);
  });

  test('getOwnerPrincipal always returns the owner, with no input', () => {
    const principal = getOwnerPrincipal();
    expect(principal.userId).toBe(OWNER_USER_ID);
    expect(principal.authType).toBe('owner');
    expect(principal.userEmail).toBe('');
  });

  test('getOwnerPrincipal is stable across calls (no per-request identity)', () => {
    expect(getOwnerPrincipal()).toEqual(getOwnerPrincipal());
  });
});

describe('accessTokenGate', () => {
  test('ACCESS_TOKEN empty: request without any credential passes', async () => {
    testConfig.ACCESS_TOKEN = '';
    const res = await gateApp().request('/v1/ping');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test('ACCESS_TOKEN empty: request with a bogus Bearer token still passes', async () => {
    testConfig.ACCESS_TOKEN = '';
    const res = await gateApp().request('/v1/ping', {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    expect(res.status).toBe(200);
  });

  test('ACCESS_TOKEN set: request without a token gets 401', async () => {
    testConfig.ACCESS_TOKEN = 'test-token';
    const res = await gateApp().request('/v1/ping');
    expect(res.status).toBe(401);
  });

  test('ACCESS_TOKEN set: wrong Bearer token gets 401', async () => {
    testConfig.ACCESS_TOKEN = 'test-token';
    const res = await gateApp().request('/v1/ping', {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    expect(res.status).toBe(401);
  });

  test('ACCESS_TOKEN set: correct Bearer token passes', async () => {
    testConfig.ACCESS_TOKEN = 'test-token';
    const res = await gateApp().request('/v1/ping', {
      headers: { Authorization: 'Bearer test-token' },
    });
    expect(res.status).toBe(200);
  });

  test('ACCESS_TOKEN set: correct access_token cookie passes', async () => {
    testConfig.ACCESS_TOKEN = 'test-token';
    const res = await gateApp().request('/v1/ping', {
      headers: { Cookie: 'access_token=test-token' },
    });
    expect(res.status).toBe(200);
  });

  test('ACCESS_TOKEN set: wrong access_token cookie gets 401', async () => {
    testConfig.ACCESS_TOKEN = 'test-token';
    const res = await gateApp().request('/v1/ping', {
      headers: { Cookie: 'access_token=wrong-token' },
    });
    expect(res.status).toBe(401);
  });
});
