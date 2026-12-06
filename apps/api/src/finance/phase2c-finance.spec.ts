import {
  assertChapaVerification,
  chapaCompletionBlock,
  providerAmountToCents,
  completedChapaRetryMatches,
  providerReferenceConflict,
  staffMayApprovePayment,
} from './chapa-completion';
import {
  buildInstallmentDrafts,
  installmentCreationBlockReason,
} from './installment-plan';

const expected = {
  txRef: 'C1-1001',
  amountCents: 250_00,
  currency: 'ETB',
  reference: 'C1-1001',
};

const verified = {
  status: 'success',
  amount: '250.00',
  currency: 'ETB',
  txRef: 'C1-1001',
  providerReference: 'chapa-ref-1',
};

describe('Chapa completion', () => {
  it('accepts a verified provider transaction for the same payment', () => {
    expect(() => assertChapaVerification(expected, verified)).not.toThrow();
  });

  it('rejects a provider status that is not success', () => {
    expect(() =>
      assertChapaVerification(expected, { ...verified, status: 'failed' }),
    ).toThrow('not successful');
  });

  it('rejects an amount that does not match and ignores extra precision', () => {
    expect(providerAmountToCents('250.00')).toBe(250_00);
    expect(providerAmountToCents('250.005')).toBeNull();
    expect(() =>
      assertChapaVerification(expected, { ...verified, amount: '249.99' }),
    ).toThrow('does not match');
  });

  it('rejects a different currency, transaction, or reused provider reference', () => {
    expect(() =>
      assertChapaVerification(expected, { ...verified, currency: 'USD' }),
    ).toThrow('currency');
    expect(() =>
      assertChapaVerification(expected, { ...verified, txRef: 'C1-other' }),
    ).toThrow('does not belong');
    expect(
      providerReferenceConflict(
        ['C1-1002|chapa-ref-1'],
        'C1-1001',
        'chapa-ref-1',
      ),
    ).toBe(true);
    expect(
      providerReferenceConflict(['C1-1002|other'], 'C1-1001', 'chapa-ref-1'),
    ).toBe(false);
  });

  it('treats a completed payment as idempotent and blocks failed or cancelled payments', () => {
    expect(chapaCompletionBlock('COMPLETED')).toBe('already-completed');
    expect(chapaCompletionBlock('FAILED')).toBe('Payment is no longer pending');
    expect(chapaCompletionBlock('PENDING')).toBeNull();
  });

  it('accepts a completed retry only for the stored provider transaction', () => {
    expect(
      completedChapaRetryMatches('C1-1001|chapa-ref-1', 'C1-1001', 'chapa-ref-1'),
    ).toBe(true);
    expect(
      completedChapaRetryMatches('C1-1001|chapa-ref-1', 'C1-1001', 'other-ref'),
    ).toBe(false);
    expect(completedChapaRetryMatches('C1-1001', 'C1-1001', 'chapa-ref-1')).toBe(
      false,
    );
  });

  it('does not let staff approve a Chapa payment directly', () => {
    expect(staffMayApprovePayment('CHAPA')).toBe(false);
    expect(staffMayApprovePayment('CASH')).toBe(true);
    expect(staffMayApprovePayment('BANK_TRANSFER')).toBe(true);
  });

  it('keeps a failed verification from describing a completed payment', () => {
    const payment = { status: 'PENDING', holds: 1 };
    expect(() => {
      assertChapaVerification(expected, { ...verified, status: 'pending' });
      payment.status = 'COMPLETED';
      payment.holds = 0;
    }).toThrow('not successful');
    expect(payment).toEqual({ status: 'PENDING', holds: 1 });
  });
});

describe('atomic installment creation', () => {
  const due = new Date('2026-02-01T00:00:00.000Z');

  it('builds every installment in one plan that sums to the fee', () => {
    const drafts = buildInstallmentDrafts(10_000, 3, due);
    expect(drafts).toHaveLength(3);
    expect(drafts.reduce((sum, row) => sum + row.amountCents, 0)).toBe(10_000);
    expect(drafts.map((row) => row.amountCents)).toEqual([3333, 3333, 3334]);
  });

  it('keeps a single-installment fee on the fee itself', () => {
    expect(buildInstallmentDrafts(10_000, 1, due)).toEqual([]);
  });

  it('rejects installments after a fee-level hold or completed fee-level allocation', () => {
    expect(
      installmentCreationBlockReason({
        feeLevelHoldCount: 1,
        completedFeeLevelAllocationCount: 0,
      }),
    ).toMatch(/fee-level hold/);
    expect(
      installmentCreationBlockReason({
        feeLevelHoldCount: 0,
        completedFeeLevelAllocationCount: 1,
      }),
    ).toMatch(/fee-level allocation/);
    expect(
      installmentCreationBlockReason({
        feeLevelHoldCount: 0,
        completedFeeLevelAllocationCount: 0,
      }),
    ).toBeNull();
  });
});
