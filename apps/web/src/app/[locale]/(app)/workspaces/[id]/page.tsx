'use client';

import { ProjectHome } from '@kortix/ui/workspace';
import { isNewSessionRequested, uiRoutes } from '@kortix/ui';
import { useProjectSendGate } from '@/hooks/projects/use-project-send-gate';
import { ManusThreeColumnShell } from '@/features/manus-shell/manus-three-column-shell';
import { useComposerPrefillStore } from '@kortix/ui/internal/stores/composer-prefill-store';
import { useFeatureFlag } from '@kortix/sdk/react';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';

import { resolveHomeLanding } from './home-landing';
import { promptFromSearchParams } from './prompt-from-search-params';

export default function ProjectIndexPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // The send itself is the package's (`useProjectHomeSend` inside
  // ProjectHome). This gate runs first and refuses a send the account cannot run.
  const beforeSend = useProjectSendGate(projectId);

  // Spaces on: home is the person's own space (`resolveHomeLanding`), unless
  // the person asked for a new session (`?new=1`, `newSessionHref`).
  const channels = useFeatureFlag(projectId, 'chat');
  const landing = resolveHomeLanding({
    flagLoading: channels.isLoading,
    channelsOn: channels.enabled,
    newSessionRequested: isNewSessionRequested(searchParams),
  });
  const channelHref = landing.kind === 'space' ? `${uiRoutes().project(projectId)}/chat` : null;

  // `/workspaces/start?q=<prompt>` forwards its query string onto this route
  // unchanged (see `withCurrentQuery` in `../start/page.tsx`), landing here as
  // `/workspaces/<id>?q=<prompt>`. Seed the one-shot prefill store — ProjectHome
  // and the channel composer (space-view.tsx) consume it — then leave the URL
  // without `q` so a refresh doesn't re-seed the same prompt. `seededRef`
  // guards against re-seeding on every render once the navigation lands.
  // ONE effect owns both navigations from this page (the channel redirect and
  // the strip): two `router.replace` calls raced, and the strip could win.
  const seededRef = useRef(false);
  useEffect(() => {
    if (!projectId || landing.kind === 'wait') return;
    const prompt = seededRef.current ? null : promptFromSearchParams(searchParams);
    if (prompt) {
      seededRef.current = true;
      useComposerPrefillStore.getState().setPrefill(projectId, prompt);
    }
    // Not under the setup modal (`setup/page.tsx` renders this page beneath
    // it): leaving for the space would close the modal it was opened for.
    if (channelHref && !pathname.endsWith('/setup')) {
      router.replace(channelHref);
      return;
    }
    if (!prompt) return;

    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('q');
    const query = nextParams.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [searchParams, pathname, projectId, router, landing.kind, channelHref]);

  // Until the flag and the redirect resolve, draw nothing: home would mount,
  // flash and consume the `?q=` prefill before the redirect. Accepted cost:
  // one blank frame for a flag-off project on a cold detail load.
  if (landing.kind !== 'home') return null;
  return (
    <ManusThreeColumnShell projectId={projectId}>
      <ProjectHome projectId={projectId} beforeSend={beforeSend} onboarding />
    </ManusThreeColumnShell>
  );
}
