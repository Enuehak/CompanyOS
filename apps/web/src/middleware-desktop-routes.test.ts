import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

import { middleware } from './middleware';

// The Windows runner checks the tree out with CRLF line endings, so the
// source read below carries `\r\n`; normalize to `\n` before matching
// multi-line literals (the `/` gate assertion), which are written with `\n`.
// Single-line matches are unaffected, but normalizing once keeps every
// assertion below line-ending agnostic.
const source = readFileSync(join(import.meta.dir, 'middleware.ts'), 'utf8').replace(
  /\r\n/g,
  '\n',
);
// apps/web/src -> apps/desktop-electron/src/nav-rules.js, the Electron shell's
// navigation rules. Its comment above APP_PATH_PREFIXES states the list MUST
// equal DESKTOP_ALLOWED_ROUTES in apps/web/src/middleware.ts, and
// nav-rules.test.js asserts the two lists are equal. The list used to live in
// main.js.
const desktopNavRulesSource = readFileSync(
  join(import.meta.dir, '../../desktop-electron/src/nav-rules.js'),
  'utf8',
);

describe('desktop route allowlist', () => {
  test('/workspaces (and /workspaces/new under it) is reachable inside the desktop shell (web middleware half)', () => {
    const list = source.slice(
      source.indexOf('const DESKTOP_ALLOWED_ROUTES'),
      source.indexOf('export async function middleware'),
    );
    expect(list).toContain("'/workspaces'");
  });

  // Final-review FIX 3: the web half above was pinned, but the Electron
  // main-process half never was — that gap is exactly what let `/workspaces/new` go
  // missing from `APP_PATH_PREFIXES` while `DESKTOP_ALLOWED_ROUTES` already
  // had it. A full-frame navigation to `/workspaces/new` (a deep link, an external
  // open, `target=_blank`) fell through `isAppPath` and opened the create
  // page in the user's system browser instead of the desktop window. Both
  // halves of the pair must be asserted, in the SAME test file, or a future
  // drift on either side goes unnoticed again.
  test('/new is reachable inside the desktop shell (Electron main-process half) — MUST stay in sync with the web half above', () => {
    const start = desktopNavRulesSource.indexOf('const APP_PATH_PREFIXES');
    const end = desktopNavRulesSource.indexOf('function isAppPath');
    // Guard the slice: a moved or renamed anchor yields an empty string, and
    // an empty list fails with a message that hides where the list went.
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const shellList = desktopNavRulesSource.slice(start, end);
    expect(shellList).toContain("'/workspaces'");
    // Shipped builds and old links still open /projects/... and /new: they stay
    // in the window, and next.config redirects them to /workspaces/....
    expect(shellList).toContain("'/projects'");
    expect(shellList).toContain("'/new'");
    const webList = source.slice(
      source.indexOf('const DESKTOP_ALLOWED_ROUTES'),
      source.indexOf('export async function middleware'),
    );
    const webRoutes = [...webList.matchAll(/'(\/[^']*)'/g)].map((m) => m[1]);
    expect(webRoutes.length).toBeGreaterThan(10);
    expect(webRoutes.filter((route) => !shellList.includes(`'${route}'`))).toEqual([]);
  });

  test('/workspaces is NOT public — maintenance mode still takes it over', () => {
    const publicList = source.slice(
      source.indexOf('const PUBLIC_ROUTES'),
      source.indexOf('const DESKTOP_ALLOWED_ROUTES'),
    );
    expect(publicList).not.toContain("'/workspaces");
  });
});

describe('desktop site root', () => {
  const desktopRequest = (path: string) =>
    new NextRequest(
      new Request(`https://dev.kortix.com${path}`, {
        headers: { 'user-agent': 'Mozilla/5.0 KortixDesktop/0.1.0' },
      }),
    );

  // The shell launches at `/`. It must reach the `/` redirect (the landing
  // door, or the remembered project), not the marketing site. There is no
  // sign-in any more — the app runs as the single fixed owner — so the door
  // is the same for every visitor.
  // An installed shell loads only its own app paths (/projects, not
  // /workspaces): the door is /projects/start, served from /workspaces/start
  // (src/lib/workspace-redirects.ts).
  test('a desktop `/` lands on the door, never the list or marketing', async () => {
    const response = await middleware(desktopRequest('/'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://dev.kortix.com/projects/start');
  });

  test('desktop `/` passes the gate to the landing-door redirect', () => {
    const gate = source.slice(source.indexOf("includes('KortixDesktop')) {"));
    expect(gate.slice(0, gate.indexOf('if (!isAllowed)'))).toContain("pathname === '/' ||");
    expect(source).toContain(
      "if (pathname === '/') {\n    return finalizeEnvironmentAccess(\n      NextResponse.redirect(new URL(defaultLandingPath",
    );
  });

  test('other marketing paths still bounce to the door', async () => {
    const response = await middleware(desktopRequest('/pricing'));
    expect(response.headers.get('location')).toBe('https://dev.kortix.com/projects/start');
  });
});
