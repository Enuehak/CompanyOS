import { describe, expect, test } from 'bun:test';

// Personal (single-user, self-hosted) fork: billing is permanently off.
// The atomic admission hold is gone: checkBillingActive always allows and
// never takes a hold, so no wallet debit, no `holdUsd`, and no denial
// (`insufficient_credits` / `no_account`) can occur. This file pins that for
// the exact account states that used to take a hold or deny: a solvent
// wallet, a drained wallet, no credit account at all, and an active
// subscription at $0 or with credit. The gate reads no billing state at all
// (billing-gate.ts), so there is nothing to mock here.

const { assertBillingActive, checkBillingActive } = await import(
  '../billing/services/billing-gate'
);

describe('checkBillingActive — always allow, never an admission hold', () => {
  test('every account state is admitted with no hold and no holdUsd', async () => {
    for (const accountId of [
      'acct-solvent',
      'acct-drained',
      'acct-no-row',
      'acct-subscription-zero',
      'acct-subscription-credit',
    ]) {
      const result = await checkBillingActive(accountId);
      expect(result).toEqual({ ok: true });
      expect('holdUsd' in result).toBe(false);
    }
  });

  test('assertBillingActive resolves and never throws for the old denial states', async () => {
    for (const accountId of ['acct-drained', 'acct-no-row', 'acct-subscription-zero']) {
      await expect(assertBillingActive(accountId)).resolves.toEqual({ ok: true });
    }
  });
});
