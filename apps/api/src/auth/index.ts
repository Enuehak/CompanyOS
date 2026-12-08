// Auth-side server endpoints (single-user fork, no Supabase).
//
// Sign-in, sign-out, MFA, password and token refresh no longer exist: there
// is one fixed owner and no user session to create or revoke. The only route
// kept is GET /v1/auth/user, which answers the owner principal so existing
// clients that read "who am I" keep working.

import { createRoute, z } from '@hono/zod-openapi';
import { ownerAuth } from '../middleware/auth';
import type { AppEnv } from '../types';
import { makeOpenApiApp, json, errors, auth } from '../openapi';
import { getOwnerPrincipal } from '../shared/owner';

export const authRouter = makeOpenApiApp<AppEnv>();

authRouter.use('/*', ownerAuth);

authRouter.openapi(
  createRoute({
    method: 'get',
    path: '/user',
    operationId: 'auth.user.get',
    'x-kortix-action': 'none',
    'x-kortix-exposure': 'human',
    tags: ['auth'],
    summary: 'The fixed owner principal (no login)',
    ...auth,
    responses: {
      200: json(z.object({ user: z.object({ id: z.string() }).passthrough() }), 'The owner'),
      ...errors(401),
    },
  }),
  async (c: any) => {
    return c.json({ user: { id: getOwnerPrincipal().userId } });
  },
);
