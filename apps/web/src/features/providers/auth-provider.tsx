'use client';

import { fixedOwnerUser } from '@/lib/owner';
import type { User } from '@supabase/supabase-js';
import { createContext, type ReactNode, useCallback, useContext, useMemo } from 'react';

/**
 * The browser's view of the session. There is no sign-in and no session in
 * this fork: the app runs as the single fixed owner (`lib/owner.ts`), so
 * `session` is always null and `user` is always the owner. The shape stays
 * so the device-authorize pages and every other `useAuth()` consumer keep
 * compiling: they read `session?.access_token` and treat null as signed out.
 */
export interface AuthSession {
  access_token: string;
  token_type: string;
  expires_in: number;
  /** Unix seconds. */
  expires_at: number;
  user: User;
}

type AuthContextType = {
  session: AuthSession | null;
  user: User | null;
  isLoading: boolean;
  bootstrapError: Error | null;
  retryAuth: () => void;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** The one owner. No bootstrap, no network, no loading state. */
export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const retryAuth = useCallback(() => {}, []);
  const signOut = useCallback(async () => {}, []);

  const value = useMemo<AuthContextType>(
    () => ({
      session: null,
      user: fixedOwnerUser(),
      isLoading: false,
      bootstrapError: null,
      retryAuth,
      signOut,
    }),
    [retryAuth, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
