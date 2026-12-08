import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const WEB_ROOT = resolve(import.meta.dir, '../../../../../..');
const LAYOUT = resolve(WEB_ROOT, 'src/app/[locale]/(app)/workspaces/[id]/layout.tsx');
const MIDDLEWARE = resolve(WEB_ROOT, 'src/middleware.ts');

/**
 * The project layout deliberately does NOT verify the session: there is no
 * sign-in any more — the app runs as the single fixed owner — so there is no
 * session to verify and no auth gate in the middleware at all.
 *
 * What still matters is the public-route split: PUBLIC_ROUTES and the adjacent
 * STATIC_PUBLIC_ROUTES skip the maintenance-mode takeover (and the
 * landing-disabled redirect), so adding `/workspaces` to either would let a
 * maintenance lockdown leave the project shell reachable. Both lists are
 * pinned here so that fails loudly instead of silently.
 */
describe('project layout auth contract', () => {
  test('middleware does not treat /workspaces as a public route', () => {
    const source = readFileSync(MIDDLEWARE, 'utf8');
    const publicRoutesStart = source.indexOf('const PUBLIC_ROUTES');
    const staticPublicRoutesStart = source.indexOf('const STATIC_PUBLIC_ROUTES');

    // Guard the markers themselves: if either is renamed or deleted, indexOf
    // returns -1 and the slice below silently runs to end-of-file (or is
    // empty), which would make the /workspaces check below pass for the wrong
    // reason instead of failing loudly.
    expect(publicRoutesStart).toBeGreaterThan(-1);
    expect(staticPublicRoutesStart).toBeGreaterThan(-1);

    const publicRoutes = source.slice(publicRoutesStart, staticPublicRoutesStart);

    expect(publicRoutes.length).toBeGreaterThan(0);
    expect(publicRoutes).not.toMatch(/'\/(?:workspaces|projects)'/);
  });

  test('middleware does not treat /workspaces as a static public route', () => {
    const source = readFileSync(MIDDLEWARE, 'utf8');
    const staticPublicRoutesStart = source.indexOf('const STATIC_PUBLIC_ROUTES');
    const markdownNegotiationRoutesStart = source.indexOf('const MARKDOWN_NEGOTIATION_ROUTES');

    // STATIC_PUBLIC_ROUTES is a second, semantically identical public list
    // sitting directly below PUBLIC_ROUTES: routes.some(pathname === route)
    // short-circuits to the locale rewrite before the maintenance gate. It
    // is also the more likely place a future author adds a route, since it
    // is the adjacent list. Same marker guard as above, for the same reason.
    expect(staticPublicRoutesStart).toBeGreaterThan(-1);
    expect(markdownNegotiationRoutesStart).toBeGreaterThan(-1);

    const staticPublicRoutes = source.slice(
      staticPublicRoutesStart,
      markdownNegotiationRoutesStart,
    );

    expect(staticPublicRoutes.length).toBeGreaterThan(0);
    expect(staticPublicRoutes).not.toMatch(/'\/(?:workspaces|projects)'/);
  });

  test('middleware has no auth gate — a non-public route renders in the request locale', () => {
    const source = readFileSync(MIDDLEWARE, 'utf8');

    expect(source).not.toContain("url.pathname = '/auth'");
    expect(source).not.toContain('if (authError || !user)');
    expect(source).toContain('There is no auth gate');
  });

  test('the project layout does not create a Supabase server client', () => {
    const source = readFileSync(LAYOUT, 'utf8');

    expect(source).not.toContain('@/lib/supabase/server');
    expect(source).not.toContain('auth.getUser');
  });
});
