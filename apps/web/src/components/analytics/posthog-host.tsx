'use client';

/**
 * Starts PostHog on every page once the browser is idle, links the visitor to
 * the fixed owner (which also decides session replay), and re-applies the
 * per-page masking rule on each navigation. Renders nothing. See
 * lib/analytics/posthog-client.ts.
 */

import { setReplayUser, startPostHog, syncPostHogPage } from '@/lib/analytics/posthog-client';
import { useAuth } from '@/features/providers/auth-provider';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

type PostHog = NonNullable<Awaited<ReturnType<typeof startPostHog>>>;

function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 4000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 1500);
  return () => window.clearTimeout(id);
}

export function PostHogHost() {
  const pathname = usePathname();
  const { user } = useAuth();
  const [posthog, setPosthog] = useState<PostHog | null>(null);

  // Start after hydration and the first paint, with the fixed owner. There is
  // no session to wait for: the owner is known on the first render.
  useEffect(() => {
    let cancelled = false;
    const cancelIdle = whenIdle(() => {
      void startPostHog(user ? { id: user.id, createdAt: user.created_at } : null).then(
        (client) => {
          if (!cancelled) setPosthog(client);
        },
      );
    });
    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [user]);

  useEffect(() => {
    if (!posthog || !user) return;
    // The user id only: no email or name goes to PostHog (data minimization).
    posthog.identify(user.id, undefined, { signed_up_at: user.created_at });
    setReplayUser(posthog, { id: user.id, createdAt: user.created_at });
  }, [posthog, user]);

  useEffect(() => {
    if (posthog) syncPostHogPage(posthog, pathname);
  }, [posthog, pathname]);

  return null;
}
