'use client';

import { useQuery } from '@tanstack/react-query';

export const PROFILE_QUERY_KEY = ['account', 'profile'] as const;

export interface ProfileIdentity {
  name: string;
  email: string;
  avatarUrl: string;
}

/**
 * The signed-in person's name, email and picture. The Profile pane edits them;
 * the Preferences sidebar header shows them. One query key, so an edit in the
 * pane refreshes the header too.
 *
 * There is no session in this fork: the single fixed owner has no stored
 * name, email or avatar, so the identity always reads empty.
 */
export function useProfileIdentity(enabled = true) {
  return useQuery({
    queryKey: PROFILE_QUERY_KEY,
    queryFn: async (): Promise<ProfileIdentity> => {
      return { name: '', email: '', avatarUrl: '' };
    },
    staleTime: 10_000,
    enabled,
  });
}

export function profileInitials(name: string): string {
  return (
    name
      .split(' ')
      .map((part) => part[0])
      .join('')
      .toUpperCase()
      .slice(0, 2) || 'U'
  );
}
