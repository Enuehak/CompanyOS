import { describe, expect, test } from 'bun:test';
import { NextRequest } from 'next/server';

// An installed desktop shell opens its pre-Workspaces paths
// (/projects…, /new). The middleware must rewrite them onto the /workspaces
// pages: a next.config rewrite runs after the middleware and sees only
// /ko/projects/…, so on prod every shell launch answered 404.
// There is no sign-in any more — the app runs as the single fixed owner —
// so no session cookie is involved: the mapping is purely the user agent.
const { middleware } = await import('./middleware');

const DESKTOP_UA = 'Mozilla/5.0 (Macintosh) Chrome/140.0.0.0 Safari/537.36 KortixDesktop/0.1.0';
const BROWSER_UA = 'Mozilla/5.0 (Macintosh) Chrome/140.0.0.0 Safari/537.36';

function request(path: string, userAgent: string): NextRequest {
  return new NextRequest(`https://kortix.test${path}`, { headers: { 'user-agent': userAgent } });
}

function rewrittenPath(response: Response): string | null {
  const rewrite = response.headers.get('x-middleware-rewrite');
  return rewrite ? new URL(rewrite).pathname : null;
}

describe('a desktop shell gets the /workspaces page for its legacy paths', () => {
  test.each([
    ['/projects/start', '/ko/workspaces/start'],
    ['/projects', '/ko/workspaces'],
    ['/projects/p1', '/ko/workspaces/p1'],
    ['/projects/p1/sessions/s1', '/ko/workspaces/p1/sessions/s1'],
    ['/new', '/ko/workspaces/new'],
    ['/de/projects/p1', '/de/workspaces/p1'],
  ])('%s renders %s in place', async (path, page) => {
    const response = await middleware(request(path, DESKTOP_UA));
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(rewrittenPath(response)).toBe(page);
  });

  test('a /workspaces path and a non-legacy path keep their page', async () => {
    expect(rewrittenPath(await middleware(request('/workspaces/start', DESKTOP_UA)))).toBe('/ko/workspaces/start');
    expect(rewrittenPath(await middleware(request('/settings/billing', DESKTOP_UA)))).toBe('/ko/settings/billing');
    expect(rewrittenPath(await middleware(request('/newsletter', DESKTOP_UA)))).not.toBe('/ko/workspaces/newsletter');
  });

  test('a browser never gets the desktop mapping', async () => {
    expect(rewrittenPath(await middleware(request('/workspaces/start', BROWSER_UA)))).toBe('/ko/workspaces/start');
  });
});
