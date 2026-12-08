import { describe, expect, test } from 'bun:test';

// Personal (single-user, self-hosted) fork: billing is permanently off.
// checkBillingAdmission, checkBillingActive and assertBillingActive always
// allow: every account id answers `{ ok: true }`, no admission hold is ever
// taken, and no denial (`no_account` / `insufficient_credits` /
// `subscription_required`) or 402 can occur, whatever the account row, the
// wallet balance, or the billing flag says. The gate reads no billing state
// at all (billing-gate.ts), so there is nothing to mock here. `BillingGateError`
// still exists — llm-gateway/admit.ts and hooks.ts import it — but nothing
// throws it now; the last describe pins its unchanged shape.

const { assertBillingActive, checkBillingActive, checkBillingAdmission, BillingGateError } =
  await import('./billing-gate');

// Account ids standing in for the states that used to decide the gate: a
// funded wallet, a drained wallet, no credit account at all, an active
// subscription at $0 or with credit, and a lapsed subscription with a
// deep-negative wallet. The gate takes only the id, so each id is just a
// label for one old denial case.
const ACCOUNT_IDS = [
  'acct-funded',
  'acct-drained',
  'acct-no-row',
  'acct-subscription-zero',
  'acct-subscription-credit',
  'acct-lapsed-negative',
] as const;

describe('checkBillingAdmission — always allow, no hold', () => {
  test('every account id is admitted and no credits are deducted', async () => {
    for (const accountId of ACCOUNT_IDS) {
      expect(await checkBillingAdmission(accountId)).toEqual({ ok: true });
    }
  });
});

describe('checkBillingActive — always allow, no hold', () => {
  test('every account id answers ok with no holdUsd', async () => {
    for (const accountId of ACCOUNT_IDS) {
      const result = await checkBillingActive(accountId);
      expect(result).toEqual({ ok: true });
      expect('holdUsd' in result).toBe(false);
    }
  });
});

describe('assertBillingActive — resolves, never throws', () => {
  test('every account id resolves to ok', async () => {
    for (const accountId of ACCOUNT_IDS) {
      await expect(assertBillingActive(accountId)).resolves.toEqual({ ok: true });
    }
  });
});

describe('BillingGateError — the class still exists with its old shape', () => {
  test('constructing it carries the reason, balance and 402 body', async () => {
    const gateError = new BillingGateError(
      'insufficient_credits',
      -9237.85,
      'Out of credits. Top up or raise your plan to keep your agents running.',
      'acct-lapsed-negative',
      { hasSubscription: true, billingState: 'payment_failed' },
    );
    expect(gateError).toBeInstanceOf(BillingGateError);
    expect(gateError.reason).toBe('insufficient_credits');
    expect(gateError.balance).toBe(-9237.85);
    expect(gateError.status).toBe(402);
    const body = await gateError.res!.clone().json();
    expect(body.code).toBe('insufficient_credits');
    expect(body.account_id).toBe('acct-lapsed-negative');
    expect(body.balance).toBe(-9237.85);
    expect(body.billing_state).toBe('payment_failed');
    expect(body.has_subscription).toBe(true);
    expect('billing_model' in body).toBe(false);
  });
});
