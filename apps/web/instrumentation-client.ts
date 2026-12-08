// First: zod must be jitless before any import below parses a schema.
import '@/lib/zod-jitless';
import './sentry.client.config';
import * as Sentry from '@sentry/nextjs';

// Instrument client-side navigations for performance tracing
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
