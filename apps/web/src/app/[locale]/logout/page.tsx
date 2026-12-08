'use client';

import { PROJECT_LANDING_PATH } from '@kortix/ui/internal/lib/onboarding/landing-destination';
import { useTranslations } from '@/i18n/use-translations';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import Loading from '@kortix/ui/loading';

/**
 * `/logout` — type the URL, and you land on the front door.
 *
 * There is no sign-in and no sign-out in this fork: the app runs as the
 * single fixed owner, so there is nothing to end. The URL stays as a typed
 * escape hatch — a bookmarked `/logout` lands on the app instead of a dead
 * page — and it stays public, so it never bounces anywhere first.
 */
export default function LogoutPage() {
  const tI18nComplete = useTranslations('hardcodedUi.i18nComplete');
  const router = useRouter();
  useEffect(() => {
    router.replace(PROJECT_LANDING_PATH);
  }, [router]);

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-3">
      <Loading className="size-5 shrink-0" />
      <p className="text-muted-foreground text-sm" aria-live="polite">
        {tI18nComplete.raw('text7d2e71d27419')}
      </p>
    </main>
  );
}
