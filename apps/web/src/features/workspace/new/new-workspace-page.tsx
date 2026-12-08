'use client';

import { useTranslations } from '@/i18n/use-translations';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { DesktopCloseButton } from '@/components/desktop/desktop-close-button';
import { useAuth } from '@/features/providers/auth-provider';
import { AccountTopBar } from '@/features/workspace/account-top-bar';
import { WorkspaceCreateForm } from './workspace-create-form';

/**
 * `/workspaces/new`: the shared create form (`WorkspaceCreateForm`) in one
 * centered column, no card. A user must never be trapped here: the web row
 * links back to `/workspaces`, and the desktop shell shows its close button.
 */
export function NewWorkspacePage() {
  const t = useTranslations('newWorkspace');
  const { user } = useAuth();
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center gap-6 px-6 py-16">
      {/* No `relative` on <main> on purpose: with no positioned ancestor in
          this tree, the bar's `absolute` resolves against the initial
          containing block — the true viewport edges — rather than the centered
          max-w-md column. */}
      <AccountTopBar
        email={user?.email ?? null}
        name={user?.user_metadata?.name}
        avatarUrl={user?.user_metadata?.avatar_url}
        // While the create is in flight the back escape is withheld (KRTX-4551):
        // a customer who leaves mid-create lands on a list without the
        // workspace and can resubmit, and the handoff is the only thing to
        // look at while the wait runs. The pill returns the moment the create
        // resolves or fails.
        back={submitting ? undefined : { href: '/workspaces', label: t('actions.back') }}
        // Desktop only. The shell has no browser toolbar, so without this the
        // account menu was the only way off this page there. `replace`, not
        // `push`: `/workspaces/new` is where the user left, not somewhere to return to.
        trailing={
          submitting ? null : <DesktopCloseButton onClose={() => router.replace('/workspaces')} />
        }
      />
      <WorkspaceCreateForm onSubmittingChange={setSubmitting} />
    </main>
  );
}
