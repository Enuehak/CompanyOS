/**
 * Optional shared ACCESS_TOKEN gate (single-user fork).
 *
 * `ACCESS_TOKEN` unset or empty: local-only mode, every request passes.
 * `ACCESS_TOKEN` set: a request passes only when `Authorization: Bearer
 * <token>` or the `access_token` cookie equals it, compared in constant
 * time. Anything else gets 401. The gate runs before any auth middleware,
 * so it also covers routes whose own auth is the owner principal.
 * Exception: `/v1/webhooks/*` and `/v1/billing/webhooks/*` bypass the gate
 * entirely, because external signed webhooks verify their own signature and
 * never carry the token.
 */

import { timingSafeEqual } from 'node:crypto';
import { getCookie } from 'hono/cookie';
import type { Context, Next } from 'hono';
import { config } from '../config';
import { bearerToken } from '../shared/bearer-token';

function constantTimeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

export async function accessTokenGate(c: Context, next: Next) {
  // External signed webhooks verify their own signature, so they never
  // carry the access token. Bypass the gate for the webhook prefixes only.
  if (c.req.path.startsWith('/v1/webhooks/') || c.req.path.startsWith('/v1/billing/webhooks/')) return next();
  const expected = config.ACCESS_TOKEN;
  if (!expected) return next();
  const presented =
    bearerToken(c.req.header('Authorization')) ?? getCookie(c, 'access_token') ?? null;
  if (presented && constantTimeEqual(presented, expected)) return next();
  return c.json({ error: 'unauthorized', error_description: 'Invalid or missing access token' }, 401);
}
