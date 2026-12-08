/**
 * Optional shared ACCESS_TOKEN gate for Next.js route handlers (single-user fork).
 *
 * Web port of `apps/api/src/middleware/access-token.ts`, same semantics:
 *
 * `ACCESS_TOKEN` unset or empty: local-only mode, every request passes.
 * `ACCESS_TOKEN` set: a request passes only when `Authorization: Bearer
 * <token>` or the `access_token` cookie equals it, compared in constant
 * time. Anything else gets 401.
 *
 * The gate is the owner check: there is no sign-in and no session in this
 * fork, so presenting the access token is what proves the caller is the
 * single fixed owner (`lib/owner.ts`).
 */

import type { NextRequest } from 'next/server';

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function presentedToken(request: NextRequest): string | null {
  const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (bearer) return bearer;
  return request.cookies.get('access_token')?.value ?? null;
}

/** True when the request passes the ACCESS_TOKEN gate (see module doc). */
export function isAccessTokenAuthorized(request: NextRequest): boolean {
  const expected = process.env.ACCESS_TOKEN;
  if (!expected) return true;
  const presented = presentedToken(request);
  if (!presented) return false;
  return constantTimeEqual(presented, expected);
}
