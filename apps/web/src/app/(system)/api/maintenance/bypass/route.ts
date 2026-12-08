import { isAccessTokenAuthorized } from '@/lib/access-token-gate';
import {
  MAINTENANCE_BYPASS_COOKIE,
  MAINTENANCE_BYPASS_TTL_SECONDS,
  createBypassToken,
} from '@/lib/maintenance-bypass';
import { FIXED_OWNER_ID } from '@/lib/owner';
import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// ---------------------------------------------------------------------------
// POST /api/maintenance/bypass — admin only. Mints a signed, httpOnly bypass
// cookie so a platform admin keeps access during Full Lockdown. Middleware
// verifies the cookie and lets these requests through the maintenance redirect.
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  // No Supabase session in this fork: the ACCESS_TOKEN gate is the owner
  // admin check (see `lib/access-token-gate.ts`). The token is minted for
  // the single fixed owner.
  if (!isAccessTokenAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const token = await createBypassToken(FIXED_OWNER_ID);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(MAINTENANCE_BYPASS_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: MAINTENANCE_BYPASS_TTL_SECONDS,
  });
  return res;
}

// ---------------------------------------------------------------------------
// DELETE /api/maintenance/bypass — clear the bypass cookie (re-lock yourself).
// Any authenticated user may clear their own cookie.
// ---------------------------------------------------------------------------

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(MAINTENANCE_BYPASS_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return res;
}
