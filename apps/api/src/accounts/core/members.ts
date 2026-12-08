// The members directory of a personal account: one person, the owner.
//
// Team management was retired with the single-user fork (the team rows in
// `routes/retired.ts` stay gone: invite, resend, leave, per-member reads and
// writes all answer 410). The stock web app still reads the directory when it
// loads a workspace — `listAccountMembers` in
// `packages/sdk/.../projects-client/accounts.ts` feeds the account hub and the
// SCIM card — and a 410 there surfaces as an error toast over an otherwise
// working screen. So the LIST route comes back, answering the only truth a
// personal account has: the owner, and nobody else.
//
// Two consequences are deliberate:
//  - it is a read-only directory. No add, no role change, no removal: those
//    paths remain retired.
//  - `joined_at` is the account's own `created_at`, read from the row on every
//    request. It is never a constant: a seeded workspace and an account created
//    later must not report the same date.
//
// The route is mounted on `accountsRouter`, so it is served under both names:
// `GET /v1/accounts/:workspaceId/members` (legacy, permanent) and
// `GET /v1/workspaces/:workspaceId/members` (canonical, through the family
// alias in `workspaces/index.ts`). `:workspaceId` accepts either the account id
// or the workspace id; the request gates resolve it before this handler runs.
import { createRoute, z } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import { accountMembers } from '@kortix/db';
import { auth, errors, json } from '../../openapi';
import { OWNER_USER_ID } from '../../shared/owner';
import { accountIdParam } from '../../shared/route-params';
import { db } from '../../shared/db';
import { accountsView } from '../../workspaces/rows';
import { AccountIdParam, AccountMemberSchema, accountsRouter } from './app';

/** The account row plus the owner's membership row, or null when the account does not exist. */
async function ownerRows(accountId: string) {
  const [account] = await db
    .select({ createdAt: accountsView.createdAt })
    .from(accountsView)
    .where(eq(accountsView.accountId, accountId))
    .limit(1);
  if (!account) return null;
  const [membership] = await db
    .select({ isSuperAdmin: accountMembers.isSuperAdmin })
    .from(accountMembers)
    .where(and(eq(accountMembers.accountId, accountId), eq(accountMembers.userId, OWNER_USER_ID)))
    .limit(1);
  return { createdAt: account.createdAt, isSuperAdmin: membership?.isSuperAdmin ?? false };
}

/**
 * The one row of the directory: the fixed owner, at the account's own
 * `created_at`. Every field `AccountMemberSchema` declares is present, so a UI
 * reading a badge value never meets `undefined`.
 */
function ownerMember(joinedAt: Date, isSuperAdmin: boolean) {
  return {
    user_id: OWNER_USER_ID,
    // Nobody's address: a personal workspace has no directory to show, and the
    // owner's email is not the API's to hand to a badge.
    email: null,
    avatar_url: null,
    role: 'owner' as const,
    account_role: 'owner',
    is_super_admin: isSuperAdmin,
    explicit_project_count: 0,
    projects: [],
    groups: [],
    // Personal Access Tokens are counted per member on a shared account. There
    // is nobody else's token to count, and the owner's are theirs: 0, not a
    // query that would attribute the caller's automation to the directory.
    active_pat_count: 0,
    has_verified_mfa: false,
    joined_at: joinedAt.toISOString(),
  };
}

export function registerMemberRoutes(): void {
  accountsRouter.openapi(
    createRoute({
      method: 'get',
      path: '/{workspaceId}/members',
      operationId: 'accounts.members.list',
      'x-kortix-action': 'none',
      'x-kortix-exposure': 'human',
      tags: ['accounts'],
      summary: 'List the members of the account',
      description:
        'A personal, single-user account: one row, the owner. Team management (invites, role changes, removal) ' +
        'is retired and answers 410; this read stays because the stock workspace screen loads the directory on ' +
        'every visit. `joined_at` is the account `created_at`.',
      ...auth,
      request: { params: AccountIdParam },
      responses: {
        200: json(z.array(AccountMemberSchema), 'The account directory'),
        ...errors(401, 403, 404),
      },
    }),
    async (c) => {
      const accountId = accountIdParam(c);
      const rows = await ownerRows(accountId);
      // An id that names no account is not a directory with no members: the
      // caller asked for something that is not there, and hears the same 404
      // the workspace routes answer.
      if (!rows) {
        return c.json({ error: 'Workspace not found', code: 'workspace_not_found' }, 404);
      }
      return c.json([ownerMember(rows.createdAt, rows.isSuperAdmin)], 200);
    },
  );
}
