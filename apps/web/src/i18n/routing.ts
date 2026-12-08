import { defaultLocale, locales } from './catalog.mjs';

/**
 * Locale routing shared by the middleware and its tests.
 *
 * Every page lives under `app/[locale]`. Public URLs stay unprefixed for
 * English (`/pricing`) and prefixed for an explicit language (`/de/pricing`).
 * The middleware rewrites each page request onto the segment. This module
 * holds the pure parts of that decision and must stay middleware-safe: it
 * imports the locale constants only, never a catalog loader.
 */
export type RoutingLocale = (typeof locales)[number];

export function isRoutingLocale(value: unknown): value is RoutingLocale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value);
}

/** Internal path of a page under the `[locale]` segment. */
export function localizedPathname(locale: RoutingLocale, pathname: string): string {
  return `/${locale}${pathname === '/' ? '' : pathname}`;
}

/**
 * Paths that are not pages and must reach Next without a locale prefix:
 * Route Handlers outside `app/[locale]`, the `next.config.ts` rewrite sources
 * (including `/blog`, the separate blog app), and the static `/docs` site in
 * `public/docs`. A new top-level Route Handler must be listed here;
 * `middleware-locale-routing.test.ts` scans `src/app` and fails when one is
 * missing.
 */
const NON_PAGE_PREFIXES = [
  '/_next/',
  '/api/',
  '/v1/',
  '/scim/',
  '/supabase/',
  '/ingest/',
  '/monitoring',
  '/_betterstack',
  '/docs',
  '/blog',
  '/mcp',
  '/markdown/',
  '/markdown-negotiation',
  '/install',
  '/download/',
  '/loops/',
];

/**
 * A chat sign-in link: `/slack/login/<token>` or `/teams/login/<token>`, whose
 * token is `<payload>.<signature>` (apps/api/src/channels/core/signed-state.ts).
 */
const CHAT_LOGIN_PAGE = /^\/(?:slack|teams)\/login\/[^/]+$/;

/**
 * A request for a file or a dotted Route Handler. A dot marks one, except in a
 * chat sign-in link. From #7566 (2026-09-24, every page moved under
 * `app/[locale]`) to 2026-10-01 those links skipped the locale rewrite, and
 * every Slack and Teams sign-in answered 404.
 */
function isFilePath(pathname: string): boolean {
  if (!pathname.includes('.')) return false;
  const [, first = '', ...rest] = pathname.split('/');
  return !CHAT_LOGIN_PAGE.test(isRoutingLocale(first) ? `/${rest.join('/')}` : pathname);
}

export function isNonPagePath(pathname: string): boolean {
  if (isFilePath(pathname)) return true; // files and dotted Route Handlers
  return NON_PAGE_PREFIXES.some((prefix) => {
    if (prefix.endsWith('/')) return pathname.startsWith(prefix);
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
  });
}

export { defaultLocale };
