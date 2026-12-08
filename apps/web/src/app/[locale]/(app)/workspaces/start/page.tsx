'use client';

import { Button } from '@kortix/ui/button';
import { ProjectPendingScreen } from '@/components/projects/project-pending-screen';
import Loading from '@kortix/ui/loading';
import { useAuth } from '@/features/providers/auth-provider';
import { readLastProjectId, writeLastProjectId } from '@kortix/ui/internal/lib/onboarding/last-project-cookie';
import { useCurrentAccountStore } from '@kortix/ui/internal/stores/current-account-store';
import { SignOutIcon } from '@phosphor-icons/react';
import { useTranslations } from '@/i18n/use-translations';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { decideDoor } from '@kortix/ui/workspace/project-selector/project-selector-model';
import { useProjectSelectorData } from '@/features/workspace/project-selector/use-project-selector-data';

/**
 * Carry the incoming query string onto the resolved destination.
 *
 * This door is a redirect, not a page, so anything deep-linked to it has to
 * survive the hop. Concretely: a Stripe `success_url` can target the door when
 * the browser has no remembered project yet, and dropping `?team_signup=success`
 * here would silently swallow the post-checkout refresh and celebration.
 */
function withCurrentQuery(path: string): string {
  if (typeof window === 'undefined') return path;
  const params = new URLSearchParams(window.location.search);
  // The door's own input, never carried on: `?accountId=` opens the account hub.
  params.delete(REQUESTED_ACCOUNT_PARAM);
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

/** `/workspaces/start?account=<id>`: the account an invite accept asked for
 *  (KRTX-1731). */
const REQUESTED_ACCOUNT_PARAM = 'account';

function requestedAccountId(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get(REQUESTED_ACCOUNT_PARAM) || null;
}

/**
 * `/workspaces/start` — the id-free door into the product.
 *
 * Every default entry point (post-auth redirect, `/`, the desktop shell) sends
 * the user here when the destination project id is not already known. It
 * paints the loading mark on the first frame with zero network, then asks
 * one question: is there a single obvious workspace to open?
 *
 *  - the workspace this browser last had open, if it still exists, or
 *  - the user's only workspace.
 *
 * Yes: replace the URL with `/workspaces/<id>`. No — several workspaces and no
 * memory, no workspace at all, or a pending invite — replace it with
 * `/workspaces`, the create-or-join chooser (`decideDoor`). The door never
 * creates a workspace and never renders a form of its own.
 */
export default function ProjectStartPage() {
  const router = useRouter();
  const { user } = useAuth();
  const setSelectedAccountId = useCurrentAccountStore((state) => state.setSelectedAccountId);
  const data = useProjectSelectorData();
  const decided = useRef<string | null>(null);
  const [nudge, setNudge] = useState(0);

  const failed = data.accountsQuery.isError || data.allListsFailed;
  // Invites gate the decision: a pending invite always shows the selector. A
  // failed invite read degrades to "no invites" rather than blocking entry.
  const ready = !data.listsLoading && !data.invitesQuery.isLoading && !failed;

  useEffect(() => {
    if (!ready) return;
    if (!decided.current) {
      const decision = decideDoor({
        workspaces: data.workspaces,
        inviteCount: data.invites.length,
        rememberedProjectId: readLastProjectId(user?.id),
        requestedAccountId: requestedAccountId(),
      });
      if (decision.kind === 'open') {
        // Heal the persisted selection: every account-scoped surface after this
        // navigation must agree with where the user landed.
        setSelectedAccountId(decision.accountId);
        writeLastProjectId(user?.id, decision.projectId);
        decided.current = withCurrentQuery(`/workspaces/${decision.projectId}`);
      } else {
        decided.current = withCurrentQuery('/workspaces');
      }
    }
    router.replace(decided.current);
    // A soft navigation can be dropped (a cold dev compile, a superseded
    // transition). This door has no content of its own, so a dropped replace
    // would leave the loading frame up forever. Re-issue the SAME destination
    // until this component unmounts.
    const timer = setTimeout(() => setNudge((n) => n + 1), 3000);
    return () => clearTimeout(timer);
  }, [ready, nudge, data.workspaces, data.invites.length, user?.id, router, setSelectedAccountId]);

  if (failed) {
    return <ProjectStartError onRetry={data.retryAll} />;
  }

  return <ProjectStartLoadingFrame />;
}

/**
 * Failure stays on this route with an explicit retry. `/workspaces` would
 * re-run the same failing reads, so the secondary action goes to `/workspaces/new`,
 * which the user chooses here. No default path forwards a user to `/workspaces/new`.
 */
function ProjectStartError({ onRetry }: { onRetry: () => void }) {
  const tI18nComplete = useTranslations('hardcodedUi.i18nComplete');
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="space-y-1">
        <p className="text-base font-medium">{tI18nComplete.raw('text68e8259bdf2a')}</p>
        <p className="text-muted-foreground text-sm">{tI18nComplete.raw('text4a5e6b5db2ba')}</p>
      </div>
      <div className="flex items-center gap-2">
        <Button onClick={onRetry}>{tI18nComplete.raw('textd8b8392e2c54')}</Button>
        <Button variant="secondary" asChild>
          <Link href="/workspaces/new">{tI18nComplete.raw('text954bd1fe66b4')}</Link>
        </Button>
      </div>
    </div>
  );
}

/**
 * The first frame.
 *
 * This used to be a skeleton of the project page — header bar, title, composer,
 * chips. It was a guess: this route never renders that page, it resolves a
 * project id and replaces the URL with `/workspaces/<id>`, so the skeleton only
 * ever flashed a layout the user was not about to receive.
 *
 * `ProjectPendingScreen` is shared with `loading.tsx` above and with
 * `ProjectAccessBoundary` on the far side of the redirect, so the whole
 * open-a-project path paints one frame instead of three different ones.
 */
function ProjectStartLoadingFrame() {
  return <ProjectPendingScreen />;
}
