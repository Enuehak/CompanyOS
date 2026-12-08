'use server';
import { createServerClient } from '@supabase/ssr';
import { cookies, headers } from 'next/headers';
import { KORTIX_SUPABASE_AUTH_COOKIE } from './constants';

/**
 * True when the visitor reached the app over HTTPS, so the session cookie gets
 * `Secure`. The edge forwards the visitor's scheme in `x-forwarded-proto`
 * (client hop leftmost) or Cloudflare's `cf-visitor`. Next dev stamps
 * `x-forwarded-proto: http`, so a local stack on plain HTTP gets a cookie the
 * browser keeps. With neither header the build decides: production assumes
 * HTTPS.
 */
function requestIsHttps(requestHeaders: Headers): boolean {
  const forwardedProto = requestHeaders.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (forwardedProto) return forwardedProto === 'https';
  try {
    const scheme = JSON.parse(requestHeaders.get('cf-visitor') ?? '')?.scheme;
    if (typeof scheme === 'string') return scheme === 'https';
  } catch {
    // No or malformed cf-visitor: fall through to the build default.
  }
  return process.env.NODE_ENV === 'production';
}

export async function createClient() {
  const cookieStore = await cookies();

  // IMPORTANT: NEXT_PUBLIC_ vars are inlined at build time by Next.js, so in
  // Docker containers they contain placeholder values from the build host.
  // We MUST use non-NEXT_PUBLIC_ runtime env vars (SUPABASE_URL, SUPABASE_ANON_KEY)
  // which are read at runtime from process.env, falling back to NEXT_PUBLIC_ only
  // for dev mode where they match the actual Supabase instance.
  //
  // SUPABASE_SERVER_URL is the internal Docker network URL (e.g. http://supabase-kong:8000)
  // used for server-side calls that run inside the Docker container.
  const supabaseUrl =
    process.env.SUPABASE_SERVER_URL ||
    process.env.SUPABASE_URL ||
    process.env.KORTIX_PUBLIC_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const supabaseAnonKey =
    process.env.SUPABASE_ANON_KEY ||
    process.env.KORTIX_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

  // GoTrue records the User-Agent and client IP of the request that signs in
  // (`auth.sessions`), and Settings → Security names each signed-in device by
  // them. A sign-in through this client reaches GoTrue from the server, so
  // without these it records `node` and the server's address for every
  // browser. Forward the browser's own.
  const requestHeaders = await headers();
  const forwarded: Record<string, string> = {};
  const userAgent = requestHeaders.get('user-agent');
  const clientIp = requestHeaders.get('x-forwarded-for') ?? requestHeaders.get('x-real-ip');
  if (userAgent) forwarded['user-agent'] = userAgent;
  if (clientIp) forwarded['x-forwarded-for'] = clientIp;

  const secure = requestIsHttps(requestHeaders);

  return createServerClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: forwarded },
    // The server is the only writer of the session cookie: HttpOnly, and
    // Secure when the visitor came over HTTPS. There is no session in this
    // fork and no side-panel partitioned variant.
    cookieOptions: {
      name: KORTIX_SUPABASE_AUTH_COOKIE,
      path: '/',
      sameSite: 'lax',
      secure,
      httpOnly: true,
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // The `setAll` method was called from a Server Component.
          // This can be ignored if you have middleware refreshing
          // user sessions.
        }
      },
    },
  });
}
