import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config';
import { rewriteStorageOrigin } from './storage-url';

let client: SupabaseClient | null = null;

/**
 * Get singleton Supabase client with service role key.
 * Used for Storage and the auth.admin user-management calls. It is NOT used
 * for session verification anymore: there is no user login in this fork.
 * Credit movements do not use it: billing/wallet calls the wallet SQL
 * functions over DATABASE_URL.
 *
 * When ACCESS_TOKEN is set, every request carries it as an `access_token`
 * cookie so the self-host Kong gate (pre-function in kong.yml) lets the
 * call through. Unset/empty: no cookie, same as before. The value is sent
 * raw (not percent-encoded): Kong compares it verbatim against the env
 * token, so an encoded value would never match.
 */
export function getSupabase(): SupabaseClient {
  if (!client) {
    if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    }

    client = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      ...(config.ACCESS_TOKEN
        ? { global: { headers: { Cookie: `access_token=${config.ACCESS_TOKEN}` } } }
        : {}),
    });
  }

  return client;
}

/**
 * Rewrite a Supabase Storage signed/public URL so an EXTERNAL consumer (a
 * browser, the App CLI/uploader, or a cloud sandbox fetching an attachment or
 * image) can reach it.
 *
 * On a self-host box `SUPABASE_URL` is the INTERNAL Docker hostname
 * (`http://supabase-kong:8000`) so server->Supabase calls stay on the fast
 * internal network. But supabase-js bakes that same base URL into every signed
 * URL it returns — and no external client (nor a remote sandbox) can
 * resolve `supabase-kong`, so uploads and attachment/image fetches silently
 * fail. `SUPABASE_PUBLIC_URL` is the box's public origin
 * (e.g. `https://sampleco.kortix.cloud`, which Caddy proxies `/storage/v1*` ->
 * Kong), so we swap the internal base for the public one on the way out.
 *
 * No-op (returns the URL unchanged) when `SUPABASE_PUBLIC_URL` is unset or equal
 * to `SUPABASE_URL` — i.e. on managed cloud, where `SUPABASE_URL` is already
 * public — so this only ever rewrites on a split internal/public self-host.
 */
export function toPublicStorageUrl(url: string): string {
  return rewriteStorageOrigin(url, config.SUPABASE_URL, config.SUPABASE_PUBLIC_URL);
}
