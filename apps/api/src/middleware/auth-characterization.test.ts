import { describe, expect, mock, test } from 'bun:test';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import * as crypto from '../shared/crypto';
import * as ownership from '../shared/preview-ownership';
import * as audit from './auth-audit';
import * as sentry from '../lib/sentry';
import * as context from '../lib/request-context';
import * as sso from '../iam/sso-sync';

mock.module('../shared/crypto', () => ({
  ...crypto,
  isServiceAccountToken: (token: string) => token.startsWith('kortix_sa_'),
  isAccountToken: (token: string) => token.startsWith('kortix_pat_'),
  isKortixToken: (token: string) => token.startsWith('kortix_'),
}));
mock.module('../repositories/service-accounts', () => ({
  validateServiceAccountToken: async (token: string) => token === 'kortix_sa_valid'
    ? { isValid: true, serviceAccountId: 'sa-1', accountId: 'account-1' }
    : { isValid: false, error: 'Invalid service account' },
}));
// Spread the real module: the in-process caller (`auth-in-process.ts`) reads
// another export of it.
import * as realAccountTokens from '../repositories/account-tokens';
mock.module('../repositories/account-tokens', () => ({
  ...realAccountTokens,
  validateAccountToken: async (token: string) => token === 'kortix_pat_valid'
    ? { isValid: true, userId: 'user-1', accountId: 'account-1', projectId: 'project-1', tokenId: 'pat-1' }
    : { isValid: false, error: 'Invalid PAT' },
}));
mock.module('../repositories/api-keys', () => ({
  validateSecretKey: async (token: string) => token === 'kortix_sb_valid'
    ? { isValid: true, type: 'sandbox', sandboxId: 'sandbox-1', accountId: 'account-1', keyId: 'key-1' }
    : { isValid: false, error: 'Invalid Kortix token' },
}));
mock.module('../oauth/access-token', () => ({
  isOAuthAccessToken: (token: string) => token.startsWith('kortix_oat_'),
  oauthScopeAllowsPath: (scopes: string[]) => scopes.includes('kortix'),
  validateOAuthAccessToken: async (token: string) => token === 'kortix_oat_valid'
    ? { isValid: true, userId: 'user-1', accountId: 'account-1', clientId: 'client-1', scopes: ['kortix'] }
    : { isValid: false, error: 'Invalid OAuth access token' },
}));
// Single-user fork: any bearer that is not a machine credential resolves to
// the fixed owner (shared/owner.ts). No JWT verification happens anywhere.
import { OWNER_USER_ID } from '../shared/owner';
mock.module('../shared/preview-ownership', () => ({ ...ownership, canAccessPreviewSandbox: async () => true }));
const loginFails: Array<Parameters<typeof audit.auditLoginFail>[0]> = [];
mock.module('./auth-audit', () => ({
  ...audit,
  auditLoginSuccess: () => {},
  auditLoginFail: (args: Parameters<typeof audit.auditLoginFail>[0]) => {
    loginFails.push(args);
  },
}));
mock.module('../lib/sentry', () => ({ ...sentry, setSentryUser: () => {} }));
mock.module('../lib/request-context', () => ({ ...context, setContextField: () => {} }));
mock.module('../iam/sso-sync', () => ({ ...sso, syncSsoMembership: async () => {} }));
mock.module('../iam/actor', () => ({
  buildActor: async () => null,
  // drives/project-folder.ts and projects/lib/session-token-grant.ts import these; inert in this suite.
  actorForToken: async () => null,
  loadTokenBinding: Object.assign(async () => null, { invalidate: () => {}, clear: () => {} }),
}));

const { ownerAuth, combinedAuth, apiKeyAuth } = await import('./auth');

function appFor(auth: typeof ownerAuth) {
  const app = new Hono();
  app.use('/*', auth);
  app.get('/v1/projects/project-1', (c) => c.json({
    userId: c.get('userId' as never) ?? null,
    accountId: c.get('accountId' as never) ?? null,
    authType: c.get('authType' as never) ?? null,
    tokenProjectId: c.get('tokenProjectId' as never) ?? null,
  }));
  app.get('/v1/mfa', (c) => c.json({ mfaAal: c.get('mfaAal' as never) ?? null }));
  app.get('/v1/p/sandbox-1/8000/view', (c) => c.json({
    userId: c.get('userId' as never) ?? null,
    accountId: c.get('accountId' as never) ?? null,
    authType: c.get('authType' as never) ?? null,
    tokenProjectId: c.get('tokenProjectId' as never) ?? null,
  }));
  app.onError((error, c) => c.json({ error: error.message }, error instanceof HTTPException ? error.status : 500));
  return app;
}

describe('auth principal characterization', () => {
  for (const [name, auth] of [['ownerAuth', ownerAuth], ['combinedAuth', combinedAuth]] as const) {
    for (const [token, expected] of [
      ['kortix_sa_valid', { userId: 'sa-1', accountId: 'account-1', authType: 'service_account', tokenProjectId: null }],
      ['kortix_pat_valid', { userId: 'user-1', accountId: 'account-1', authType: 'pat', tokenProjectId: 'project-1' }],
      ['kortix_oat_valid', { userId: 'user-1', accountId: 'account-1', authType: 'oauth', tokenProjectId: null }],
      ['jwt-valid', { userId: OWNER_USER_ID, accountId: null, authType: 'owner', tokenProjectId: null }],
    ] as const) {
      test(`${name} resolves ${token}`, async () => {
        const response = await appFor(auth).request('/v1/projects/project-1', { headers: { Authorization: `Bearer ${token}` } });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual(expected);
      });
    }
    // No JWT verification exists anymore, so no token carries an MFA
    // assurance level: a former aal2 JWT is the owner, with mfaAal null.
    test(`${name} records no MFA level for a former JWT bearer`, async () => {
      const response = await appFor(auth).request('/v1/mfa', { headers: { Authorization: 'Bearer ' + 'jwt-aal2' } });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ mfaAal: null });
    });
    // ownerAuth is header-optional: a missing, empty, or unknown bearer is
    // the owner, never a 401. combinedAuth still requires a token, but any
    // bearer that is not a machine credential is the owner too.
    test(`${name} accepts missing and malformed credentials as the owner`, async () => {
      for (const headers of [{}, { Authorization: 'Bearer ' }, { Authorization: 'Bearer ' + 'jwt-valid' }, { Authorization: 'Bearer ' + 'jwt-aal2' }] as Record<string, string>[]) {
        const response = await appFor(auth).request('/v1/projects/project-1', { headers });
        if (name === 'ownerAuth' || (headers.Authorization ?? '').startsWith('Bearer jwt-')) {
          expect(response.status).toBe(200);
          expect(await response.json()).toEqual({ userId: OWNER_USER_ID, accountId: null, authType: 'owner', tokenProjectId: null });
        } else {
          expect(response.status).toBe(401);
        }
      }
    });
  }

  test('ownerAuth accepts a sandbox key only on its allowed sink', async () => {
    const app = new Hono();
    app.use('/*', ownerAuth);
    app.post('/v1/platform/boot-timeline', (c) => c.json({ userId: c.get('userId' as never), accountId: c.get('accountId' as never), authType: c.get('authType' as never) }));
    const allowed = await app.request('/v1/platform/boot-timeline', { method: 'POST', headers: { Authorization: 'Bearer kortix_sb_valid' } });
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ userId: 'account-1', accountId: 'account-1', authType: 'apiKey' });
    expect((await appFor(ownerAuth).request('/v1/projects/project-1', { headers: { Authorization: 'Bearer kortix_sb_valid' } })).status).toBe(401);
  });

  test('combinedAuth resolves preview cookie and rejects project scope on another project', async () => {
    const app = appFor(combinedAuth);
    const cookie = await app.request('/v1/p/sandbox-1/8000/view', { headers: { Cookie: '__preview_session=kortix_sa_valid' } });
    expect(cookie.status).toBe(200);
    expect(await cookie.json()).toEqual({ userId: 'sa-1', accountId: 'account-1', authType: 'service_account', tokenProjectId: null });
    expect((await app.request('/v1/projects/project-2', { headers: { Authorization: 'Bearer kortix_pat_valid' } })).status).toBe(403);
  });

  test('apiKeyAuth accepts a sandbox key and rejects malformed credentials', async () => {
    const app = appFor(apiKeyAuth);
    const valid = await app.request('/v1/projects/project-1', { headers: { Authorization: 'Bearer kortix_sb_valid' } });
    expect(valid.status).toBe(200);
    expect(await valid.json()).toEqual({ userId: null, accountId: 'account-1', authType: 'apiKey', tokenProjectId: null });
    for (const header of [undefined, 'Bearer ', 'Bearer jwt-valid', 'Bearer kortix_sb_invalid']) {
      expect((await app.request('/v1/projects/project-1', { headers: header ? { Authorization: header } : {} })).status).toBe(401);
    }
  });

  // KRTX-2168: one 401 body served both "no header at all" and "present but
  // not a Bearer scheme", so an edge that strips the header and a browser
  // answering an HTTP auth challenge were indistinguishable in recorded
  // shapes. The middleware must separate the two in the response body AND in
  // the audit reason, and a received-but-invalid Bearer token keeps its own
  // third failure in both channels.
  test('apiKeyAuth separates a missing header from a non-Bearer scheme', async () => {
    const app = appFor(apiKeyAuth);
    const errorOf = async (response: Response) => ((await response.json()) as { error: string }).error;

    loginFails.length = 0;
    const absent = await app.request('/v1/projects/project-1');
    expect(absent.status).toBe(401);
    expect(await errorOf(absent)).toBe('Missing Authorization header');
    expect(loginFails.at(-1)?.reason).toBe('missing_auth_header');

    loginFails.length = 0;
    const basic = await app.request('/v1/projects/project-1', { headers: { Authorization: 'Basic a29ydGl4OnBhc3N3b3Jk' } });
    expect(basic.status).toBe(401);
    expect(await errorOf(basic)).toBe('Unsupported Authorization scheme: expected "Bearer <token>"');
    expect(loginFails.at(-1)?.reason).toBe('invalid_auth_scheme');

    loginFails.length = 0;
    const junk = await app.request('/v1/projects/project-1', { headers: { Authorization: 'Bearer not-a-kortix-token' } });
    expect(junk.status).toBe(401);
    expect(await errorOf(junk)).toBe('Invalid token format — expected kortix_ prefix');
    expect(loginFails.at(-1)?.reason).toBe('bad_token_format');
  });
});
