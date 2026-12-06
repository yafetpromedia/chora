export const CHAPA_CURRENCY = 'ETB';

export type ProviderVerification = {
  status: string;
  amount: string;
  currency: string;
  txRef: string;
  providerReference: string;
};

export type ExpectedChapaPayment = {
  txRef: string;
  amountCents: number;
  currency: string;
  reference: string | null;
};

/** Whole cents from a provider decimal string. Rejects floats and extra precision. */
export function providerAmountToCents(amount: string): number | null {
  const text = amount.trim();
  const match = /^(\d+)\.(\d{1,2})$/.exec(text) ?? /^(\d+)$/.exec(text);
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = (match[2] ?? '').padEnd(2, '0');
  if (!Number.isSafeInteger(whole)) return null;
  return whole * 100 + Number(fraction);
}

export function assertChapaVerification(
  expected: ExpectedChapaPayment,
  verified: ProviderVerification,
): void {
  if (verified.status !== 'success') {
    throw new Error('Chapa payment was not successful');
  }
  if (verified.txRef !== expected.txRef) {
    throw new Error('Chapa transaction does not belong to this payment');
  }
  if (verified.currency.trim().toUpperCase() !== expected.currency.toUpperCase()) {
    throw new Error('Chapa currency does not match this payment');
  }
  if (!verified.providerReference.trim() || verified.providerReference.includes('|')) {
    throw new Error('Chapa provider reference is missing');
  }
  const paidCents = providerAmountToCents(verified.amount);
  if (paidCents == null || paidCents !== expected.amountCents) {
    throw new Error('Paid amount does not match expected fee');
  }
  const reference = expected.reference;
  const combined = `${expected.txRef}|${verified.providerReference}`;
  if (reference !== expected.txRef && reference !== combined) {
    throw new Error('Chapa transaction does not belong to this payment');
  }
}

export function staffMayApprovePayment(method: string): boolean {
  return method !== 'CHAPA';
}

/** Null means the payment can still be verified. `already-completed` is an idempotent success. */
export function chapaCompletionBlock(
  status: string,
): 'already-completed' | 'Payment is no longer pending' | null {
  if (status === 'COMPLETED') return 'already-completed';
  if (status !== 'PENDING') return 'Payment is no longer pending';
  return null;
}

/** A completed payment can be retried only for the provider transaction already stored. */
export function completedChapaRetryMatches(
  reference: string | null,
  txRef: string,
  providerReference: string,
): boolean {
  if (!providerReference.trim() || providerReference.includes('|')) return false;
  return reference === `${txRef}|${providerReference}`;
}

export function providerReferenceConflict(
  otherReferences: string[],
  txRef: string,
  providerReference: string,
): boolean {
  const combined = `${txRef}|${providerReference}`;
  return otherReferences.some(
    (reference) =>
      reference === providerReference ||
      reference === combined ||
      reference.endsWith(`|${providerReference}`),
  );
}
