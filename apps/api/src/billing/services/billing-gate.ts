import { HTTPException } from 'hono/http-exception';
import type { BillingState } from './billing-state';

// Personal (single-user, self-hosted) fork: billing is permanently off.
// The gates below always allow — every account runs without a subscription,
// a credit balance, or a 402. The billing switch
// (KORTIX_BILLING_INTERNAL_ENABLED) defaults to false and the /v1/billing/*
// routes already 404 when it is off (billing/index.ts); these functions no
// longer consult it, the credit row, or the wallet at all, so no caller can
// be blocked by a missing row or a drained wallet.
//
// `BillingGateError` stays: llm-gateway/admit.ts and hooks.ts import it, and
// a future re-enable would throw it again. Nothing throws it now.

type BillingGateReason = 'subscription_required' | 'insufficient_credits' | 'no_account' | 'plan_upgrade_required';

export interface BillingGateOk {
  ok: true;
  // Set on every billing-enabled admission: this call ATOMICALLY reserved
  // (deducted) this many dollars from the account as an admission hold.
  //
  // Absent on this fork: no hold is ever taken.
  holdUsd?: number;
}

export interface BillingGateBlocked {
  ok: false;
  reason: BillingGateReason;
  balance: number;
  message: string;
  // Whether the account has a subscription row at all.
  hasSubscription: boolean;
  billingState: BillingState;
}

/**
 * Thrown by `assertBillingActive` on a blocked account. A plain `HTTPException`
 * only exposes the real reason (`subscription_required` vs `insufficient_credits`
 * vs `no_account`) inside its JSON `res` body — which a caller can't read
 * without consuming the Response stream, so both the in-process pipeline
 * (`packages/llm-gateway`'s handler.ts `admit()`) and the out-of-process RPC
 * path (`authorizeRequest()`) used to just hardcode `subscription_required`
 * for every 402 here. Carrying `.reason` directly on the thrown error lets both
 * read the real cause synchronously, no body parsing required.
 */
export class BillingGateError extends HTTPException {
  constructor(
    readonly reason: BillingGateReason,
    readonly balance: number,
    message: string,
    accountId: string,
    extra?: {
      hasSubscription?: boolean;
      billingState?: BillingState;
    },
  ) {
    super(402, {
      message,
      res: new Response(
        JSON.stringify({
          error: message,
          code: reason,
          balance,
          has_subscription: extra?.hasSubscription ?? false,
          // The unambiguous state — what every client should branch on.
          billing_state: extra?.billingState ?? 'no_subscription',
          // The blocked account — so the upgrade dialog scopes to it instead of
          // the caller's primary account (see web error-handler → openUpgradeDialog).
          account_id: accountId,
        }),
        { status: 402, headers: { 'content-type': 'application/json' } },
      ),
    });
  }
}

/**
 * The gate for EVERY caller that is not the LLM gateway: session create,
 * `/start`, a prompt, an attachment upload, an App wake. Always allows on
 * this fork — no subscription, no credit check, no admission hold.
 */
export async function checkBillingAdmission(
  _accountId: string,
): Promise<{ ok: true } | BillingGateBlocked> {
  return { ok: true };
}

/**
 * LLM GATEWAY ONLY. Used to DEBIT the account (the admission hold); the
 * gateway settle was the only code that refunded it. Always allows on this
 * fork and takes no hold.
 */
export async function checkBillingActive(
  _accountId: string,
): Promise<BillingGateOk | BillingGateBlocked> {
  return { ok: true };
}

export async function assertBillingActive(accountId: string): Promise<BillingGateOk> {
  const result = await checkBillingActive(accountId);
  if (result.ok) return result;
  throw new BillingGateError(result.reason, result.balance, result.message, accountId, {
    hasSubscription: result.hasSubscription,
    billingState: result.billingState,
  });
}
