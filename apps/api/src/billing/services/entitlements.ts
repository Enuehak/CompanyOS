// Account-level tier + entitlement resolution.
//
// Personal (single-user, self-hosted) fork: billing is permanently off, so
// every entitlement decision below always allows. `getAccountTier` /
// `getCachedAccountTier` still resolve the stored plan key from the DB —
// resolve-candidates consults the key for the BYOK platform-fee decision —
// but no boolean gate in this module ever denies on it.

import type { TierEntitlements } from '../../types';
import type { getCreditAccount } from '../repositories/credit-accounts';
import { invalidateAccountBilling, resolveAccountBilling } from './billing-cache';

/** Every entitlement, granted: this fork has no tiers to withhold one on. */
const ALL_ENTITLEMENTS: TierEntitlements = {
  sso: true,
  scim: true,
  rbac: true,
  auditAccess: true,
  branding: true,
};

/**
 * Resolve the plan key backing an account ('none' if no billing row).
 * This is the EFFECTIVE plan: an active admin-issued trial overlays the stored
 * `credit_accounts.tier`. Uncached — callers that
 * want the hot-path cache use `getCachedAccountTier`.
 *
 * A stored tier that is not in the catalog normalizes to 'none' (fail-closed),
 * which is what `getTier()` already did to it at every downstream use.
 */
export async function getAccountTier(accountId: string): Promise<string> {
  return (await resolveAccountBilling(accountId, { fresh: true })).features.key;
}

/**
 * getAccountTier with the shared 30s billing cache — the SINGLE cache for the
 * whole control plane (billing-cache.ts). Used on the gateway auth hot path
 * (every chat-completions request authenticates, withResolvedTier in
 * llm-gateway/hooks.ts) AND by resolveCandidates (llm-gateway/resolution/
 * resolve-candidates.ts) for the BYOK platform-fee/waiver decision and the
 * managed-model gate. Every one of those reads the same cached value and
 * expires at the same wall-clock instant for a given account, so an upgrade or
 * downgrade can never be visible to one decision and invisible to another.
 * Plans change rarely; 30s is fine.
 */
// `now` is injectable (defaults to Date.now()) purely so the 30s TTL boundary
// is unit-testable without a real wall-clock sleep — every production call
// site leaves it unset and gets the real clock.
export async function getCachedAccountTier(
  accountId: string,
  now: number = Date.now(),
): Promise<string> {
  return (await resolveAccountBilling(accountId, { now })).features.key;
}

/**
 * Whether the account may use Kortix-managed model credentials (vs BYOK only).
 * THE single request-time answer for the whole control plane — the gateway auth
 * hot path, resolveCandidates' managed gate, the Slack/Teams channel model
 * gate, the sandbox-provision gateway mount, and every model-picker/catalog
 * narrowing consult this instead of deriving it from a tier string themselves,
 * so a per-feature override and the trial overlay cannot skew
 * between surfaces. Shares the billing cache (same TTL, same invalidation).
 */
export async function accountMayUseManagedModels(
  _accountId: string,
  _now: number = Date.now(),
): Promise<boolean> {
  // Billing off (local / self-hosted): the tier system is a no-op and every
  // account sees the full lineup. Always allowed on this fork.
  return true;
}

/**
 * Invalidate the cached billing view for one account (or the whole cache when
 * no id is given). Kept under its historical name because many call sites
 * import it; it is a thin alias of `invalidateAccountBilling`, which now also
 * covers what `clearAccountLimitCache` used to clear separately.
 */
export function invalidateCachedAccountTier(accountId?: string): void {
  invalidateAccountBilling(accountId);
}

/**
 * The full enterprise entitlement set for an account. Always all-true on
 * this fork: there is no plan to withhold one on.
 */
export async function getAccountEntitlements(
  _accountId: string,
  _prefetchedAccount?: Awaited<ReturnType<typeof getCreditAccount>>,
): Promise<TierEntitlements> {
  return { ...ALL_ENTITLEMENTS };
}

/** Whether an account's plan unlocks a specific enterprise feature. Always true. */
export async function accountHasEntitlement(
  _accountId: string,
  _key: keyof TierEntitlements,
): Promise<boolean> {
  return true;
}
