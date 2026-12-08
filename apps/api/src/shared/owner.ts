/**
 * Single-user fork: the one fixed owner principal.
 *
 * Supabase user login is removed. Every request that is not a machine
 * credential (service account, PAT, OAuth token, sandbox token) acts as this
 * owner. The id is a synthetic UUID that never collides with a real user row.
 */

export const OWNER_USER_ID = '00000000-0000-0000-0000-000000000001';

export interface OwnerPrincipal {
  userId: string;
  userEmail: string;
  authType: 'owner';
}

export function getOwnerPrincipal(): OwnerPrincipal {
  return { userId: OWNER_USER_ID, userEmail: '', authType: 'owner' };
}
