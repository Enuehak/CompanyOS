import { defaultLocale, locales } from '@/i18n/catalog.mjs';
import { isNonPagePath, localizedPathname } from '@/i18n/routing';
import {
  authorizeEnvironment,
  deriveEnvironmentAccessCookie,
  ENVIRONMENT_ACCESS_COOKIE,
} from '@/lib/environment-protection';
import { legalShortPathRedirectUrl, legalTermsRedirectUrl } from '@/lib/legal-terms-redirect';
import { canonicalPublicPath } from '@/lib/canonical-public-path';
import { MAINTENANCE_BYPASS_COOKIE, verifyBypassToken } from '@/lib/maintenance-bypass';
import { getMaintenanceConfig } from '@/lib/maintenance-store';
import {
  LAST_PROJECT_COOKIE,
  PROJECT_LANDING_PATH,
  resolveDefaultLandingPath,
} from '@kortix/ui/internal/lib/onboarding/landing-destination';
import { FIXED_OWNER_ID } from '@/lib/owner';
import type { NextRequest } from 'next/server';
import { desktopShellPath, isDesktopShell, workspacePathOfDesktopLegacy } from './lib/workspace-redirects';
import { NextResponse } from 'next/server';

type Locale = (typeof locales)[number];

// next-intl reads this request header when a surface has no `[locale]` root
// param (Server Actions, Route Handlers). See i18n/request.ts.
const NEXT_INTL_LOCALE_HEADER = 'X-NEXT-INTL-LOCALE';

// Public application surfaces that support explicit locale routing for SEO
// and unauthenticated language verification (/de/about, /sr/pricing, etc.).
const MARKETING_ROUTES = [
  '/',
  '/about',
  '/blog',
  '/careers',
  '/changelog',
  '/contact',
  '/design-system',
  '/developers',
  '/loopmaxxing',
  '/download',
  '/enterprise',
  '/legal',
  '/pricing',
  '/security',
  '/self-hosted',
  '/services',
  '/case-studies',
  '/framework',
  '/multiplayer',
  '/sovereign',
  '/compliance',
  '/use-cases',
  '/white-label',
  // Surface pages: where Kortix runs. /cli, /slack and /teams are also app
  // prefixes (auth flows under them), so they are EXACT_MARKETING_ROUTES.
  '/desktop',
  '/mobile',
];

// Marketing pages whose slug is ALSO an app prefix: /slack/install, /slack/login/<token>, /teams/install and /teams/login/<token>
// are app flows, not marketing pages. Every other list here matches
// by prefix, which would make those flows public. These match the exact path
// only, with or without a locale prefix, and nothing under it.
const EXACT_MARKETING_ROUTES = ['/slack', '/teams'];

function isExactMarketingPath(pathname: string): boolean {
  if (EXACT_MARKETING_ROUTES.includes(pathname)) return true;
  const [, first = '', ...rest] = pathname.split('/');
  return (
    rest.length === 1 &&
    (locales as readonly string[]).includes(first) &&
    EXACT_MARKETING_ROUTES.includes(`/${rest[0]}`)
  );
}

// Pure marketing/promo routes that a self-host with the landing page disabled
// (KORTIX_PUBLIC_DISABLE_LANDING_PAGE) should NOT serve — they bounce to the
// app. Functional public routes (/docs, /legal,
// /share, /download, /maintenance, …) stay reachable; only the
// marketing site itself is deactivated.
const SELF_HOST_MARKETING_ONLY = [
  '/about',
  '/launch',
  '/stories',
  '/self-hosted',
  '/careers',
  '/changelog',
  '/contact',
  '/developers',
  '/loopmaxxing',
  '/enterprise',
  '/pricing',
  '/services',
  '/case-studies',
  '/framework',
  '/multiplayer',
  '/sovereign',
  '/compliance',
  '/use-cases',
  '/security',
  '/white-label',
  '/desktop',
  '/mobile',
];

// Routes that don't require authentication
const PUBLIC_ROUTES = [
  '/', // Homepage should be public!
  '/logout', // No sign-out exists any more; the page redirects to the landing door
  '/legal',
  '/share', // Shared content should be public
  '/secret-intake', // Agent-minted secret setup links — token-gated, MUST be openable with no login (e.g. from a Slack link)
  '/connect', // Agent-minted connector sign-in links (Composio, MCP) — token-gated, MUST be openable with no login (distinct from authed /connectors)
  '/master-login', // Master password admin login
  '/docs', // Product documentation (Fumadocs) should be public
  '/about', // About page should be public
  '/self-hosted', // marketing page should be public
  '/white-label', // marketing page should be public
  '/desktop', // surface page: the desktop app
  '/mobile', // surface page: the mobile app
  '/careers', // Careers page should be public
  '/changelog', // Public release notes (sourced from GitHub Releases)
  '/install',
  '/install.sh',
  '/mcp', // Public MCP server card (/mcp/server-card) naming the API's MCP server
  '/download', // Desktop installer redirector (per-platform latest)
  '/design-system', // Living design system / brand guidelines should be public
  '/presentation', // Legacy deck paths, now 307'd to /presentations (next.config.ts)
  '/presentations', // Deck index + every registered deck. Link-shared, noindex, no login
  '/launch', // Launch page + marketing design reference. Link-shared, noindex until announced
  '/stories', // Scroll stories, one campaign page each (/stories/<slug>), public, unauthenticated

  '/rauch', // Rauch-style particle rendering of the Kortix symbol — public, unauthenticated
  '/contact', // Request-a-demo / contact page should be public
  '/developers', // Developer walkthrough landing page should be public
  '/loopmaxxing', // The developer landing loopmaxxing.sh serves at its root
  '/countryerror', // Country restriction error page should be public
  '/enterprise', // Enterprise page should be public
  '/services', // Services (AI Transformation) sales page should be public
  '/pricing', // Pricing page should be public
  '/case-studies', // Case studies page should be public
  '/framework', // Framework page should be public
  '/multiplayer', // Multiplayer AI page should be public
  '/sovereign', // Sovereign and open page should be public
  '/compliance', // Compliance page should be public
  '/use-cases', // Use cases page should be public
  '/blog', // Blog index and posts should be public
  '/security', // Security & trust page should be public
  '/maintenance', // Maintenance page must be accessible without auth
  '/debug', // Dev-only visual harnesses (tools, connecting, error) — unlinked
  '/game-of-life', // Conway's Game of Life seeded from the Kortix logo — public, unauthenticated
  '/a1o', // "All in one" — WebGL stack-layer cube landing page, public, unauthenticated
  ...locales.flatMap((locale) =>
    MARKETING_ROUTES.map((route) => `/${locale}${route === '/' ? '' : route}`),
  ),
];

// Visual, static public canvases need no session reads. Keep them
// reachable even when local encrypted env vars are not available.
const STATIC_PUBLIC_ROUTES = ['/game-of-life', '/rauch'];

const MARKDOWN_NEGOTIATION_ROUTES = new Set([
  '/',
  '/about',
  '/developers',
  '/enterprise',
  '/pricing',
]);

function supportsMarkdownNegotiation(pathname: string): boolean {
  if (MARKDOWN_NEGOTIATION_ROUTES.has(pathname)) return true;
  return (
    pathname === '/docs' || pathname.startsWith('/docs/') || /^\/use-cases\/[^/]+$/.test(pathname)
  );
}

// Desktop app (KortixDesktop UA) is a pure product surface. ONLY
// these route prefixes are allowed to render
// inside the desktop window. Every other route (the marketing homepage, blog,
// pricing, careers, contact, legal, help, docs, share, design-system, … which
// all live at root-level slugs) is bounced to /workspaces. Docs and external
// links are opened in the user's real browser by the Tauri shell, never shown
// in-app. Keep this an allowlist, not a blocklist — new marketing slugs must
// stay blocked by default.
const DESKTOP_ALLOWED_ROUTES = [
  '/workspaces',
  // The pre-2026-11-06 workspace URLs. next.config.ts redirects both to
  // /workspaces before this runs; they stay listed so the equal list of the
  // Electron shell (nav-rules.js) keeps an old link inside the window.
  '/projects',
  '/new',
  // `/workspaces/[id]/settings*` rides the `/workspaces` prefix; the account-scoped
  // `/settings/*` mount has no `[id]` segment, so without its own entry the
  // desktop shell bounces it to the landing door — including the post-sign-in
  // redirect to `/settings/billing`.
  '/settings',
  // The account-level Inbox; `/workspaces/[id]/inbox` rides `/workspaces`.
  '/inbox',
  '/invites',
  '/admin',
  '/setup',
  '/connectors',
  '/oauth',
  '/tunnel',
  // The Kortix Capture area (`/capture/[accountId]/…`): the app menu item
  // "Kortix Capture…" and its menu bar item open it.
  '/capture',
  '/github',
  '/cli',
  '/maintenance',
  '/countryerror',
  '/debug',
];

function isDecodablePath(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
}

export async function middleware(request: NextRequest) {
  // Every flow below (auth, cookies marked Secure) assumes the secure origin:
  // move a plain-HTTP visitor there before any content or auth decision.
  const httpsRedirect = httpsRedirectTarget(request);
  if (httpsRedirect) return NextResponse.redirect(httpsRedirect, 308);

  let { pathname } = request.nextUrl;
  // loopmaxxing.sh is the developer landing. Its root shows /loopmaxxing; the
  // setup guide, the installer and the loop guides are served under its own
  // name, because the copied prompt names them there; every other path is
  // kortix.com's.
  if (LOOPMAXXING_HOSTS.has(visitorHostname(request))) {
    // Before the launch the host shows nothing of its own.
    if (!loopmaxxingEnabled()) return NextResponse.redirect('https://kortix.com/', 307);
    if (pathname === '/') {
      const landing = request.nextUrl.clone();
      landing.pathname = `/${defaultLocale}/loopmaxxing`;
      return NextResponse.rewrite(landing);
    }
    if (pathname === '/loopmaxxing') return NextResponse.redirect(`https://${visitorHostname(request)}/`, 308);
    // Its own sitemap and llms.txt; robots.txt answers per host in its route.
    const own = LOOPMAXXING_SITE_FILES[pathname];
    if (own) {
      const file = request.nextUrl.clone();
      file.pathname = own;
      return NextResponse.rewrite(file);
    }
    if (!LOOPMAXXING_SERVED.test(pathname)) {
      return NextResponse.redirect(`https://kortix.com${pathname}${request.nextUrl.search}`, 307);
    }
  }
  // On kortix.com the page has one address, loopmaxxing.sh: a permanent
  // redirect gives search engines one URL to rank instead of a copy per locale.
  if (KORTIX_SITE_HOSTS.has(visitorHostname(request)) && LOOPMAXXING_PAGE.test(pathname) && loopmaxxingEnabled()) {
    return NextResponse.redirect(`https://loopmaxxing.sh/${request.nextUrl.search}`, 308);
  }
  // These are probes for server files, not product routes. A plain response also
  // avoids rendering the translated application shell for sensitive-file probes.
  if (/^\/(?:\.env(?:[./]|$)|\.git(?:\/|$)|package\.json$|etc\/passwd$)/i.test(pathname)) {
    return new NextResponse('Not found', { status: 404 });
  }
  // A path whose percent-encoding does not decode (`/%ff`, an overlong
  // `/%c0%af`) matches no route. The router answered it with a bare 500 or a
  // 200 "Page not found" page (KRTX-3239).
  if (!isDecodablePath(pathname)) {
    return new NextResponse('Bad request', { status: 400 });
  }

  // Dev and staging run behind one shared HTTP Basic credential. Read through
  // dynamic keys so the standalone container uses ECS runtime values instead of
  // build-time replacements. The gate fails closed when enabled without a secret.
  const protectionEnabled = Reflect.get(process.env, 'WEB_PROTECTION_ENABLED') as
    | string
    | undefined;
  const protectionPassword = Reflect.get(process.env, 'WEB_PROTECTION_PASSWORD') as
    | string
    | undefined;
  const authorization = request.headers.get('authorization');
  const accessCookie = request.cookies.get(ENVIRONMENT_ACCESS_COOKIE)?.value;
  const expectedAccessCookie =
    protectionEnabled === 'true' && protectionPassword
      ? await deriveEnvironmentAccessCookie(protectionPassword)
      : undefined;
  const protection = authorizeEnvironment({
    enabled: protectionEnabled,
    password: protectionPassword,
    authorization,
    accessCookie,
    expectedAccessCookie,
    pathname,
  });
  if (!protection.allowed) {
    const configurationError = protection.reason === 'configuration_error';
    return new NextResponse(
      configurationError ? 'Environment protection is not configured.' : 'Authentication required.',
      {
        status: configurationError ? 503 : 401,
        headers: configurationError
          ? { 'Cache-Control': 'no-store' }
          : {
              'Cache-Control': 'no-store',
              'WWW-Authenticate': 'Basic realm="Kortix test environment", charset="UTF-8"',
            },
      },
    );
  }

  // Slide the access window on every authorized request, not only on a Basic
  // challenge.
  //
  // The cookie carries maxAge 7 days and used to be re-set ONLY when
  // `protection.source === 'basic'`. Once a browser held the cookie every later
  // request authorized as `source === 'cookie'`, which skipped the renewal — so
  // the window never moved and the cookie expired exactly 7 days after the one
  // Basic challenge, mid-session. The next request then 401s. A 401 on an RSC
  // navigation is not a login prompt: Next sees a non-flight, non-2xx response
  // and converts the click into a full document load
  // (fetch-server-response.js:148) — the "clicking a menu item randomly hard
  // refreshes the page" report, on dev and staging.
  //
  // Renewing whenever the request is authorized makes it a sliding session. The
  // gate is unchanged: the value is still SHA-256 of the CURRENT password, so a
  // rotation still invalidates every outstanding cookie.
  const finalizeEnvironmentAccess = (response: NextResponse) => {
    if (
      protectionEnabled === 'true' &&
      (protection.source === 'basic' || protection.source === 'cookie') &&
      expectedAccessCookie
    ) {
      response.cookies.set(ENVIRONMENT_ACCESS_COOKIE, expectedAccessCookie, {
        // No `domain` — this is the only Domain-scoped cookie in the repo,
        // and `.kortix.com` sent it to EVERY subdomain: dev's middleware set
        // a cookie that staging, prod, and api.kortix.com all received on
        // every request too, regardless of which environment actually
        // authorized it. Omitting `domain` makes it host-only (RFC 6265
        // §5.3): scoped to whichever exact host issued it.
        httpOnly: true,
        maxAge: 60 * 60 * 24 * 7,
        path: '/',
        sameSite: 'lax',
        secure: true,
      });
    }
    return response;
  };

  // Public HTML pages have canonical Markdown representations. Rewrite only
  // explicit Markdown requests. Browsers keep the normal HTML representation.
  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    request.headers
      .get('accept')
      ?.split(',')
      .some((value) => value.trim().startsWith('text/markdown')) &&
    supportsMarkdownNegotiation(pathname)
  ) {
    const markdownUrl = request.nextUrl.clone();
    markdownUrl.pathname = '/markdown-negotiation';
    markdownUrl.search = '';
    markdownUrl.searchParams.set('path', pathname);
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-kortix-markdown-path', pathname);
    return finalizeEnvironmentAccess(
      NextResponse.rewrite(markdownUrl, {
        request: { headers: requestHeaders },
      }),
    );
  }

  // /blog is the blog app: next.config.ts proxies /blog and /blog/:path* to
  // KORTIX_BLOG_ORIGIN. That deployment serves public pages and files only, so
  // no session crosses to it: cookies and any Authorization header stay here.
  if (pathname === '/blog' || pathname.startsWith('/blog/')) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete('cookie');
    requestHeaders.delete('authorization');
    return finalizeEnvironmentAccess(NextResponse.next({ request: { headers: requestHeaders } }));
  }

  // The locale a request carries: English unless the URL names another one.
  // There is no profile locale any more — no sign-in, no session cookie — so
  // the default is the only implicit locale. Explicit prefixes still win
  // (rewriteToLocale below).
  const cookieLocale = (): Locale => defaultLocale;

  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon') ||
    pathname.startsWith('/v1/') ||
    pathname.startsWith('/supabase/') || // same-origin Supabase proxy (sandbox preview) — must reach the next.config rewrite, never the auth-gate
    pathname.startsWith('/api/') ||
    pathname.startsWith('/monitoring') || // Sentry error tracking tunnel (Better Stack)
    pathname.startsWith('/_betterstack') || // Better Stack browser telemetry proxy
    // Files (a dotted path, except a chat sign-in link), Route Handlers,
    // next.config rewrite sources (/scim, /ingest), and the static /docs
    // site: none is a page under app/[locale], so none may be rewritten onto
    // a locale. See i18n/routing.ts.
    isNonPagePath(pathname)
  ) {
    return finalizeEnvironmentAccess(NextResponse.next());
  }

  // ── Terms of Service → the Terms tab of /legal (permanent 308) ─────────
  // Every link points at the stable `/legal/terms`, in each locale prefix.
  // It maps onto `<prefix>/legal?tab=terms`, where the Terms render. This runs
  // before auth/locale logic: the legal page needs no session. See
  // `lib/legal-terms-redirect.ts`.
  const termsDestination = legalTermsRedirectUrl(
    pathname,
    request.nextUrl.searchParams,
    request.nextUrl,
  );
  if (termsDestination) {
    return finalizeEnvironmentAccess(NextResponse.redirect(termsDestination, 308));
  }
  // /privacy, /terms, /imprint, /subprocessors (and each locale prefix) were
  // 200 "Page not found" pages; each is a real legal page (KRTX-3256).
  const legalDestination = legalShortPathRedirectUrl(pathname, request.nextUrl.searchParams, request.nextUrl);
  if (legalDestination) {
    return finalizeEnvironmentAccess(NextResponse.redirect(legalDestination, 308));
  }
  // /Pricing, /DOCS, /DE/Pricing: a public page in another letter case was a
  // 200 "Page not found" page (KRTX-3312). /pricing/ was a 200 duplicate of
  // /pricing (KRTX-3234).
  const canonicalPath = canonicalPublicPath(
    pathname,
    [...MARKETING_ROUTES, ...EXACT_MARKETING_ROUTES, '/docs'],
    locales,
  );
  if (canonicalPath) {
    // A plain URL: a NextURL clone re-adds the request's trailing slash, and
    // /pricing/ would redirect to itself.
    const destination = new URL(request.url);
    destination.pathname = canonicalPath;
    return finalizeEnvironmentAccess(NextResponse.redirect(destination, 308));
  }

  // Normalize app paths before maintenance, desktop and authentication gates.
  const pathSegments = pathname.split('/').filter(Boolean);
  const explicitLocale = locales.find((locale) => locale === pathSegments[0]);
  const remainingPath = '/' + pathSegments.slice(1).join('/');
  const isRemainingPathMarketing =
    EXACT_MARKETING_ROUTES.includes(remainingPath) ||
    MARKETING_ROUTES.some(
      (route) => remainingPath === route || (route !== '/' && remainingPath.startsWith(route + '/')),
    );
  if (explicitLocale && !isRemainingPathMarketing) pathname = remainingPath;

  // ── Blocking maintenance mode ──────────────────────────────────────────
  // When maintenance level is "blocking" (Full Lockdown), redirect DASHBOARD /
  // app traffic to /maintenance — but NOT the public marketing/landing site.
  // A release lockdown should take the product surface offline while new
  // visitors can still reach kortix.com, the blog, pricing, docs, etc.
  // So we bypass the redirect for every public route (which already includes
  // /, /maintenance, marketing pages, docs, …) plus the admin panel
  // (so admins can disable the lockdown). Everything else — /workspaces,
  // /accounts, /invites and the other authed product routes — still gets the
  // maintenance takeover.
  const isPublicMaintenanceRoute =
    isExactMarketingPath(pathname) ||
    PUBLIC_ROUTES.some((route) => pathname === route || pathname.startsWith(route + '/'));
  const isAdminMaintenanceRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  const bypassesMaintenance = isPublicMaintenanceRoute || isAdminMaintenanceRoute;

  if (!bypassesMaintenance) {
    try {
      const config = await getMaintenanceConfig();
      if (config.level === 'blocking') {
        // Platform admins can mint a signed bypass token from the maintenance
        // page (POST /api/maintenance/bypass) to keep working during a full
        // lockdown. Honor a valid, unexpired token instead of redirecting.
        const adminBypass = await verifyBypassToken(
          request.cookies.get(MAINTENANCE_BYPASS_COOKIE)?.value,
        );
        if (!adminBypass) {
          // Preserve where the user was headed so the maintenance page can
          // send them back once the lockdown is lifted.
          const maintenanceUrl = new URL('/maintenance', request.url);
          maintenanceUrl.searchParams.set('from', pathname + (request.nextUrl.search || ''));
          return finalizeEnvironmentAccess(NextResponse.redirect(maintenanceUrl));
        }
      }
    } catch {
      // If the maintenance config is unreachable, don't block traffic
    }
  }

  // ── Desktop app: logged-in product surface only ─────────────────────────
  // The desktop shell (KortixDesktop UA) must never render marketing/docs/
  // public pages. Allow only product routes; bounce everything else to
  // /workspaces. Runs BEFORE the locale/marketing logic (irrelevant for
  // desktop). This is the authoritative gate — it catches initial loads, SSR,
  // and Next.js client/RSC navigations alike. The Tauri shell separately opens
  // docs/external links in the user's real browser.
  if (request.headers.get('user-agent')?.includes('KortixDesktop')) {
    // The site root passes: the `/` redirect below sends it into
    // the remembered project, exactly as on web. The shell launches here.
    const isAllowed =
      pathname === '/' ||
      DESKTOP_ALLOWED_ROUTES.some(
        (route) => pathname === route || pathname.startsWith(route + '/'),
      );
    if (!isAllowed) {
      // Into the latest project, not the list — the desktop shell has no
      // marketing surface, so this bounce IS the user's default destination.
      // The landing door, not the remembered project: this gate runs BEFORE
      // the landing path is resolved below, so there is no identity here to
      // check — the door re-resolves it.
      // An installed shell loads only its own app paths: /projects, not /workspaces.
      return finalizeEnvironmentAccess(
        NextResponse.redirect(new URL(desktopShellPath(PROJECT_LANDING_PATH), request.url)),
      );
    }
  }

  // Explicit marketing locales retain their static, identity-free rewrite.
  if (explicitLocale && isRemainingPathMarketing) {
    const locale = explicitLocale;
    // /de/pricing is already the internal path app/[locale]/…/pricing with
    // locale=de. Rewrite onto its normalized form (/de/ -> /de) and name the
    // locale for Server Actions. Static per-locale HTML; no identity lookup.
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-locale', locale);
    requestHeaders.set(NEXT_INTL_LOCALE_HEADER, locale);
    const target = request.nextUrl.clone();
    target.pathname = localizedPathname(locale, remainingPath);
    const response = NextResponse.rewrite(target, {
      request: { headers: requestHeaders },
    });
    // Keep the locale response header for diagnostics and cache inspection.
    // Do not persist it: language only changes permanently via profile settings.
    response.headers.set('x-locale', locale);

    return finalizeEnvironmentAccess(response);
  }

  // The page an installed desktop shell gets for its legacy paths (/projects…,
  // /new): the same page under /workspaces, served in place. The mapping must
  // happen here. A next.config rewrite runs after this middleware and sees only
  // the locale path (/en/projects/start), so it never matched: every signed-in
  // shell launch hit a 404. See src/lib/workspace-redirects.ts.
  const pagePathname =
    (isDesktopShell(request.headers.get('user-agent')) && workspacePathOfDesktopLegacy(pathname)) ||
    pathname;

  // Every unprefixed page URL is rewritten onto app/[locale] (see the
  // cookieLocale definition above for where the locale comes from).
  const rewriteToLocale = (locale: Locale) => {
    const requestHeaders = new Headers(request.headers);
    locale = explicitLocale ?? locale;
    requestHeaders.set('x-locale', locale);
    requestHeaders.set(NEXT_INTL_LOCALE_HEADER, locale);
    const target = request.nextUrl.clone();
    target.pathname = localizedPathname(locale, pagePathname);
    const response = NextResponse.rewrite(target, { request: { headers: requestHeaders } });
    response.headers.set('x-locale', locale);
    return response;
  };

  if (
    STATIC_PUBLIC_ROUTES.some((route) => pathname === route || pathname.startsWith(route + '/'))
  ) {
    return finalizeEnvironmentAccess(rewriteToLocale(cookieLocale()));
  }

  // Self-host: when the landing/marketing site is disabled
  // (KORTIX_PUBLIC_DISABLE_LANDING_PAGE — default ON for self-host), the WHOLE
  // marketing surface is deactivated: the homepage and every marketing route
  // bounce straight to the app. Functional public routes (/docs, /legal,
  // /share, …) are unaffected. Read via process.env directly —
  // NEXT_PUBLIC_ vars are inlined at build time, so in Docker containers they'd
  // carry the image's placeholder value; the runtime container env
  // (KORTIX_PUBLIC_/NEXT_PUBLIC_ set at `docker run`) is what must win here,
  // same convention as the Supabase vars below.
  const disableLandingPage =
    (process.env.KORTIX_PUBLIC_DISABLE_LANDING_PAGE ||
      process.env.NEXT_PUBLIC_DISABLE_LANDING_PAGE) === 'true';
  const isMarketingContent =
    pathname === '/' ||
    isExactMarketingPath(pathname) ||
    SELF_HOST_MARKETING_ONLY.some(
      (route) => pathname === route || pathname.startsWith(`${route}/`),
    );
  const isPublicRoute =
    isExactMarketingPath(pathname) ||
    PUBLIC_ROUTES.some((route) => pathname === route || pathname.startsWith(route + '/'));

  if (isPublicRoute && pathname !== '/' && !(disableLandingPage && isMarketingContent)) {
    return finalizeEnvironmentAccess(rewriteToLocale(cookieLocale()));
  }

  // The default destination is a WORKSPACE, not the chooser. When the
  // browser remembers which workspace was open last we jump straight there;
  // otherwise the id-free landing door opens the only one, or the
  // create-or-join chooser, behind an instant paint. It never creates one. The cookie is browser-written, so `resolveDefaultLandingPath`
  // only accepts a well-formed project id and falls back to the door.
  const landingPath = resolveDefaultLandingPath(
    request.cookies.get(LAST_PROJECT_COOKIE)?.value,
    FIXED_OWNER_ID,
  );
  // The desktop shell gates server redirects by its own path list (/projects).
  const defaultLandingPath = isDesktopShell(request.headers.get('user-agent'))
    ? desktopShellPath(landingPath)
    : landingPath;

  // The homepage is the front door, not a page: every visitor goes straight
  // to a project (or the chooser, through the landing door). There is no
  // anonymous visitor any more, so no marketing homepage to show.
  if (pathname === '/') {
    return finalizeEnvironmentAccess(
      NextResponse.redirect(new URL(defaultLandingPath, request.url)),
    );
  }

  // Self-host with the landing page disabled (see disableLandingPage above).
  if (disableLandingPage) {
    if (isMarketingContent) {
      return finalizeEnvironmentAccess(
        NextResponse.redirect(new URL(defaultLandingPath, request.url)),
      );
    }
  }

  // Every other route renders in the request locale. There is no auth gate:
  // the app runs as the single fixed owner.
  return finalizeEnvironmentAccess(rewriteToLocale(cookieLocale()));
}

/**
 * The https URL to move a plain-HTTP visitor to, or null when the request
 * already arrived over https (KRTX-3380, pentest http.contract). The edge
 * (Cloudflare -> ALB) forwards the visitor's scheme in `x-forwarded-proto`
 * — comma list, client hop leftmost — and, when it strips that header, in
 * its own `cf-visitor` JSON; checking both covers either proxy behavior.
 * `/api/health` is exempt: the target group probes it inside the VPC, and a
 * 308 there would flip healthy targets out of rotation. Defined below
 * `middleware` on purpose: middleware-desktop-routes.test.ts scrapes the
 * source between DESKTOP_ALLOWED_ROUTES and the middleware export for
 * route literals, and this helper's health path is not a desktop route.
 */
/** The hosts of the developer landing. */
const LOOPMAXXING_HOSTS = new Set(['loopmaxxing.sh', 'www.loopmaxxing.sh']);
/**
 * What those hosts serve themselves, beside the landing at their root. The
 * page's own API calls stay on the host: a redirect to kortix.com is
 * cross-origin, and the response carries no CORS header.
 */
const LOOPMAXXING_SERVED = /^\/(?:setup\.md|factory\.md|install(?:\.sh)?|loops\/[^/]+|api\/github-stars|robots\.txt)$/;
/** The host's own crawler files, rewritten to `app/loopmaxxing-site/`. */
const LOOPMAXXING_SITE_FILES: Record<string, string> = {
  '/sitemap.xml': '/loopmaxxing-site/sitemap.xml',
  '/llms.txt': '/loopmaxxing-site/llms.txt',
  '/llms-full.txt': '/loopmaxxing-site/llms.txt',
};
/** The production marketing hosts, where /loopmaxxing moves to its own domain. */
const KORTIX_SITE_HOSTS = new Set(['kortix.com', 'www.kortix.com']);
/** /loopmaxxing and every locale copy of it, such as /de/loopmaxxing. */
const LOOPMAXXING_PAGE = new RegExp(`^/(?:(?:${locales.join('|')})/)?loopmaxxing/?$`);

/** Read at request time (dynamic key), so one image serves dev with it and prod without. */
function loopmaxxingEnabled(): boolean {
  const flag =
    (Reflect.get(process.env, 'KORTIX_PUBLIC_LOOPMAXXING_ENABLED') as string | undefined) ||
    (Reflect.get(process.env, 'NEXT_PUBLIC_LOOPMAXXING_ENABLED') as string | undefined);
  return flag === 'true' || process.env.NODE_ENV === 'development';
}

/** The host the visitor typed: the forwarded one behind a proxy, else the request's. */
function visitorHostname(request: NextRequest): string {
  return hostnameOf(request.headers.get('x-forwarded-host')?.split(',')[0].trim() || request.headers.get('host') || request.nextUrl.host);
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0']);

function httpsRedirectTarget(request: NextRequest): URL | null {
  if (request.nextUrl.pathname === '/api/health') return null;
  // Local dev serves plain HTTP and Next dev stamps `x-forwarded-proto: http`
  // on every request, so without this every local page 308s to an https
  // origin nothing listens on. The `Host` header decides, not `nextUrl`: the
  // standalone server builds `nextUrl` from its bind address (`0.0.0.0`), so
  // a container's own health probe of `http://localhost:3000/` was sent to
  // `https://0.0.0.0:3000/` and every self-host frontend update rolled back
  // (2026-11-11, v0.15.5).
  const host = hostnameOf(
    request.headers.get('x-forwarded-host')?.split(',')[0].trim() || request.headers.get('host') || request.nextUrl.host,
  );
  if (LOCAL_HOSTNAMES.has(host)) return null;
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim();
  if (forwardedProto !== 'http') {
    let cfScheme: string | undefined;
    try {
      cfScheme = JSON.parse(request.headers.get('cf-visitor') ?? '')?.scheme;
    } catch {
      cfScheme = undefined;
    }
    if (cfScheme !== 'http') return null;
  }
  const url = request.nextUrl.clone();
  url.protocol = 'https:';
  // The visitor's host, on the default https port: never the bind address.
  url.host = host;
  url.port = '';
  return url;
}

/** `localhost:3000` → `localhost`, `[::1]:3000` → `[::1]`. */
function hostnameOf(host: string): string {
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  return host.split(':')[0];
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder assets: images, media, fonts, wasm, JSON data, JS/CSS
     *   (Basic-auth-free on dev/staging, like images always were)
     * - docs (static Blume site in public/docs; Markdown negotiation for it is
     *   a next.config rewrite on the Accept header)
     * - monitoring (Sentry/Better Stack error tracking tunnel)
     * - _betterstack (Better Stack browser telemetry proxy)
     * - ingest (PostHog proxy, a next.config rewrite to eu.i.posthog.com)
     */
    '/((?!_next/static|_next/image|favicon.ico|monitoring|_betterstack|ingest/|docs(?:/|$)|.*\\.(?:svg|png|jpg|jpeg|JPEG|gif|webp|avif|ico|wasm|json|woff2?|ttf|otf|js|mjs|css|map|mp4|webm|mp3|zip)$).*)',
  ],
};
