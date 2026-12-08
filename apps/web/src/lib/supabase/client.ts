import { getEnv } from '@/lib/env-config';
import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';
import { KORTIX_SUPABASE_AUTH_COOKIE } from './constants';

/**
 * Resolve the browser-facing Supabase URL as an ABSOLUTE URL.
 *
 * `getEnv().SUPABASE_URL` may be root-relative (e.g. "/supabase") in the sandbox
 * preview, where the browser deliberately hits the same origin it was served
 * from and the preview proxy (next.config.ts: /supabase/* -> in-sandbox
 * Supabase) forwards the request. supabase-js requires an ABSOLUTE URL, so
 * resolve the relative value against the current origin.
 */
function resolveBrowserSupabaseUrl(url: string): string {
  if (url.startsWith('/') && typeof window !== 'undefined') {
    return new URL(url, window.location.origin).toString().replace(/\/$/, '');
  }
  return url;
}

/**
 * Whether this Supabase instance has SAML/SSO enabled. Used to gate the
 * work-email SSO probe on the auth screen: a fresh self-hosted deployment has it
 * off, so probing would only surface a `saml_provider_disabled` 404. Fails closed
 * (returns false) on any error so SSO stays opt-in.
 */
export async function fetchSamlEnabled(): Promise<boolean> {
  try {
    const runtimeEnv = getEnv();
    const url = resolveBrowserSupabaseUrl(runtimeEnv.SUPABASE_URL);
    const key = runtimeEnv.SUPABASE_ANON_KEY;
    if (!url || !key) return false;
    const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
    if (!res.ok) return false;
    const data = (await res.json()) as { saml_enabled?: boolean };
    return Boolean(data?.saml_enabled);
  } catch {
    return false;
  }
}

/**
 * auth-js storage backed by memory only. There is no session in this fork, so
 * the session key always reads null and nothing is ever persisted; the scratch
 * map still holds the non-session keys auth-js keeps (PKCE verifiers and the
 * like) for the length of the document.
 */
function browserSessionStorage(storageKey: string) {
  const scratch = new Map<string, string>();
  return {
    async getItem(key: string): Promise<string | null> {
      if (key === storageKey) return null;
      return scratch.get(key) ?? null;
    },
    async setItem(key: string, value: string): Promise<void> {
      if (key === storageKey) return;
      scratch.set(key, value);
    },
    async removeItem(key: string): Promise<void> {
      scratch.delete(key);
    },
  };
}

let browserClient: SupabaseClient | null = null;

export function createClient(): SupabaseClient {
  const runtimeEnv = getEnv();
  const url = resolveBrowserSupabaseUrl(runtimeEnv.SUPABASE_URL);
  const key = runtimeEnv.SUPABASE_ANON_KEY;

  if (typeof window === 'undefined') {
    // Server render of a client component: no session, no storage.
    return createSupabaseClient(url || 'https://placeholder.invalid', key || 'placeholder-anon-key', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  if (!url || !key) {
    throw new Error('Missing Supabase browser environment variables');
  }

  if (!browserClient) {
    browserClient = createSupabaseClient(url, key, {
      auth: {
        storageKey: KORTIX_SUPABASE_AUTH_COOKIE,
        storage: browserSessionStorage(KORTIX_SUPABASE_AUTH_COOKIE),
        persistSession: true,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        flowType: 'pkce',
      },
    });
  }
  return browserClient;
}
