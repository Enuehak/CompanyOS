import { beforeEach, describe, expect, mock, test } from 'bun:test';

// Personal (single-user, self-hosted) fork: billing is permanently off.
// The gate always allows and a debit/settle moves no money. These tests pin
// that behavior: no tier, credit balance, or missing billing row may block a
// caller, and no wallet write may happen while billing is off.
//
// Only fake values appear here ('acct-test', 'test-token', 'tx-test').

let billingEnabled = false;
const config: Record<string, unknown> = { KORTIX_BILLING_INTERNAL_ENABLED: false };
mock.module('../../config', () => ({ config }));

// entitlements.ts reads the billing cache at import time only; the functions
// under test never call it, so it is stubbed to keep this file off the DB.
mock.module('../../billing/services/billing-cache', () => ({
  resolveAccountBilling: async () => {
    throw new Error('billing cache unused in this file');
  },
  invalidateAccountBilling: () => {},
}));

const walletDebit = mock(async (_input: unknown) => ({
  amount: 5,
  balance: 95,
  transactionId: 'tx-test',
  replayed: false,
}));
const walletSettle = mock(async (_input: unknown) => ({
  amount: 5,
  balance: 95,
  transactionId: 'tx-test',
  replayed: false,
  overdraft: false,
}));
mock.module('../../billing/wallet', () => ({
  wallet: { debit: walletDebit, settle: walletSettle },
}));

mock.module('../../billing/services/auto-topup', () => ({
  checkAndTriggerAutoTopup: async () => {},
}));

mock.module('../../lib/logger', () => ({
  logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} },
}));

const { checkBillingAdmission, checkBillingActive, assertBillingActive } = await import(
  '../../billing/services/billing-gate'
);
const { accountHasEntitlement, accountMayUseManagedModels, getAccountEntitlements } =
  await import('../../billing/services/entitlements');
const { debitAndCheckAutoTopup, settleAndCheckAutoTopup } = await import(
  '../../billing/services/wallet-debits'
);

beforeEach(() => {
  billingEnabled = false;
  config.KORTIX_BILLING_INTERNAL_ENABLED = billingEnabled;
  walletDebit.mockClear();
  walletSettle.mockClear();
});

describe('always-allow billing gate', () => {
  test('checkBillingAdmission allows every account id', async () => {
    // The gate takes no tier or balance input at all: a missing row, a free
    // tier, and a zero balance all answer the same way.
    for (const accountId of ['acct-test', 'acct-no-row', 'acct-zero-balance', 'acct-free-tier']) {
      expect(await checkBillingAdmission(accountId)).toEqual({ ok: true });
    }
  });

  test('checkBillingActive allows with no admission hold', async () => {
    const result = await checkBillingActive('acct-test');
    expect(result).toEqual({ ok: true });
    expect('holdUsd' in result).toBe(false);
  });

  test('assertBillingActive resolves and never throws', async () => {
    await expect(assertBillingActive('acct-test')).resolves.toEqual({ ok: true });
    await expect(assertBillingActive('acct-no-row')).resolves.toEqual({ ok: true });
  });
});

describe('always-allow entitlements', () => {
  test('getAccountEntitlements grants every entitlement', async () => {
    expect(await getAccountEntitlements('acct-test')).toEqual({
      sso: true,
      scim: true,
      rbac: true,
      auditAccess: true,
      branding: true,
    });
  });

  test('accountHasEntitlement allows every entitlement key', async () => {
    for (const key of ['sso', 'scim', 'rbac', 'auditAccess', 'branding'] as const) {
      expect(await accountHasEntitlement('acct-test', key)).toBe(true);
    }
  });

  test('accountMayUseManagedModels allows every account', async () => {
    expect(await accountMayUseManagedModels('acct-test')).toBe(true);
  });
});

describe('no credit deduction while billing is off', () => {
  const debitInput = {
    accountId: 'acct-test',
    amount: 5,
    description: 'test debit',
    kind: 'llm_debit' as const,
    key: null,
  };

  test('debitAndCheckAutoTopup returns a replayed pass-through and never calls wallet.debit', async () => {
    const result = await debitAndCheckAutoTopup(debitInput);
    expect(result).toEqual({ amount: 5, balance: 0, transactionId: '', replayed: true });
    expect(walletDebit).not.toHaveBeenCalled();
  });

  test('settleAndCheckAutoTopup returns a replayed pass-through and never calls wallet.settle', async () => {
    const result = await settleAndCheckAutoTopup(debitInput);
    expect(result).toEqual({
      amount: 5,
      balance: 0,
      transactionId: '',
      replayed: true,
      overdraft: false,
    });
    expect(walletSettle).not.toHaveBeenCalled();
  });

  test('with billing on, a debit reaches the wallet (the pass-through is conditional)', async () => {
    config.KORTIX_BILLING_INTERNAL_ENABLED = true;
    const result = await debitAndCheckAutoTopup(debitInput);
    expect(walletDebit).toHaveBeenCalledTimes(1);
    expect(walletDebit).toHaveBeenCalledWith(debitInput);
    expect(result).toEqual({ amount: 5, balance: 95, transactionId: 'tx-test', replayed: false });
  });
});
