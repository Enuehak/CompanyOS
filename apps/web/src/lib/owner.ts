import type { User } from '@supabase/supabase-js';

/**
 * The single fixed owner this fork runs as. There is no sign-in, no session,
 * and no second account: every identity read in the app answers this owner.
 * The API worker uses the same value server-side.
 */
export const FIXED_OWNER_ID = '00000000-0000-0000-0000-000000000001';

/** The owner as a Supabase `User`, for the consumers that still read `useAuth().user`. */
export function fixedOwnerUser(): User {
  return {
    id: FIXED_OWNER_ID,
    app_metadata: { provider: 'owner' },
    user_metadata: {},
    aud: 'authenticated',
    created_at: new Date(0).toISOString(),
  } as User;
}
