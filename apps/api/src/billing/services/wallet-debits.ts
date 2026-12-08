import { config } from '../../config';
import { wallet } from '../wallet';
import type { DebitInput, SettleInput } from '../wallet';
import { logger } from '../../lib/logger';
import { checkAndTriggerAutoTopup } from './auto-topup';

// Personal fork: billing is off, so a debit/settle moves no money. The
// `replayed: true` result means "nothing moved" to `alertIfDrained` below
// (a replay's balance is not this debit's) and to every caller, which only
// needs the pass-through, never a ledger row.
function billingDisabledPassThrough(
  input: DebitInput,
): { amount: number; balance: number; transactionId: string; replayed: boolean } | null {
  if (config.KORTIX_BILLING_INTERNAL_ENABLED) return null;
  return { amount: input.amount, balance: 0, transactionId: '', replayed: true };
}

// Keep the check after a successful wallet result (including a replay), but
// do not wait for the Stripe charge before returning the billing result.
export async function debitAndCheckAutoTopup(input: DebitInput) {
  const passThrough = billingDisabledPassThrough(input);
  if (passThrough) return passThrough;
  const result = await wallet.debit(input);
  void checkAndTriggerAutoTopup(input.accountId);
  alertIfDrained(input.accountId, result);
  return result;
}

export async function settleAndCheckAutoTopup(input: SettleInput) {
  const passThrough = billingDisabledPassThrough(input);
  if (passThrough) return { ...passThrough, overdraft: false };
  const result = await wallet.settle(input);
  void checkAndTriggerAutoTopup(input.accountId);
  alertIfDrained(input.accountId, result);
  return result;
}

/**
 * A debit that left the wallet at $0 or below tells the owners (KRTX-1718).
 * Not on a replay, whose balance is not this debit's. Fire-and-forget, and
 * lazy, so the billing result never waits on email.
 */
function alertIfDrained(accountId: string, result: { balance?: number; replayed?: boolean }): void {
  if (result.replayed || typeof result.balance !== 'number' || result.balance > 0) return;
  const balance = result.balance;
  void import('./wallet-zero-alert')
    .then((alert) => alert.alertWalletAtZero(accountId, balance))
    .catch((err: unknown) =>
      logger.warn('[Wallet] zero-balance alert failed', { accountId, error: err instanceof Error ? err.message : String(err) }),
    );
}
